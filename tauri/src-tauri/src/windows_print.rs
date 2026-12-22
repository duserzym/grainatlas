//! Print prepared SVG pages through WebView2 with an explicit Windows paper size.
use crate::{Res, e};
use serde::{Deserialize, Serialize};
use std::mem::size_of;
#[path = "windows_print_settings.rs"]
mod plan;
use plan::{Colour, Collation, Duplex, Media, Orientation, PrintSettings};
use tauri::async_runtime::{Sender, channel, spawn_blocking};
use tauri::{WebviewWindow, webview::PlatformWebview};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, PrintCompletedHandler};
use windows::{
    Win32::{
        Foundation::POINT,
        Graphics::Printing::{
            ClosePrinter, EnumPrintersW, GetDefaultPrinterW, GetPrinterW, OpenPrinterW,
            PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W,
            PRINTER_INFO_5W,
        },
        Storage::Xps::{DC_DUPLEX, DC_PAPERSIZE, DeviceCapabilitiesW},
    },
    core::{HSTRING, Interface, PCWSTR, PWSTR},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Printers {
    names: Vec<String>,
    default_name: Option<String>,
    capabilities: Vec<PrinterCapability>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PrinterCapability {
    name: String,
    duplex: bool,
    duplex_reason: Option<String>,
}

fn duplex_capability(printer: &str) -> Res<bool> {
    let printer = HSTRING::from(printer);
    let port = printer_port(&printer).map_err(e)?;
    match unsafe { DeviceCapabilitiesW(&printer, &port, DC_DUPLEX, None, None) } {
        1 => Ok(true),
        0 => Ok(false),
        _ => Err("Windows could not read this printer's two-sided capability.".into()),
    }
}

fn default_duplex() -> String { "oneSided".into() }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PrintJob {
    printer: String,
    paper_mm: [f64; 2],
    copies: i32,
    page_ranges: String,
    #[serde(default = "default_duplex")]
    duplex: String,
}

/// The spooler fills both structures and strings inside a caller-owned buffer.
fn spooler_buffer(bytes: u32) -> Vec<usize> {
    vec![0; (bytes as usize).div_ceil(size_of::<usize>())]
}

fn printer_names() -> Res<Vec<String>> {
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let (mut needed, mut count) = (0, 0);
    // Level 4 lists installed queues from the local spooler, without querying
    // each remote printer.
    unsafe {
        let initial = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count);
        if needed == 0 {
            return initial.map(|()| Vec::new()).map_err(e);
        }
        let mut buffer = spooler_buffer(needed);
        let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast(), needed as usize);
        EnumPrintersW(
            flags,
            PCWSTR::null(),
            4,
            Some(bytes),
            &mut needed,
            &mut count,
        )
        .map_err(e)?;
        let printers =
            std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize);
        let mut names = printers
            .iter()
            .filter(|p| !p.pPrinterName.is_null())
            .map(|p| p.pPrinterName.to_string())
            .collect::<Result<Vec<_>, _>>()
            .map_err(e)?;
        names.sort_unstable();
        names.dedup();
        Ok(names)
    }
}

fn default_printer() -> Option<String> {
    let mut length = 0;
    unsafe {
        let _ = GetDefaultPrinterW(None, &mut length);
        if length == 0 {
            return None;
        }
        let mut buffer = vec![0; length as usize];
        let ptr = PWSTR(buffer.as_mut_ptr());
        GetDefaultPrinterW(Some(ptr), &mut length)
            .as_bool()
            .then(|| ptr.to_string().ok())
            .flatten()
    }
}

fn printer_port(printer: &HSTRING) -> windows::core::Result<HSTRING> {
    unsafe {
        let mut handle = PRINTER_HANDLE::default();
        OpenPrinterW(printer, &mut handle, None)?;
        let port = (|| {
            let mut needed = 0;
            let initial = GetPrinterW(handle, 5, None, &mut needed);
            if needed == 0 {
                return initial.map(|()| HSTRING::new());
            }
            let mut buffer = spooler_buffer(needed);
            let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast(), needed as usize);
            GetPrinterW(handle, 5, Some(bytes), &mut needed)?;
            let info = &*buffer.as_ptr().cast::<PRINTER_INFO_5W>();
            if info.pPortName.is_null() {
                return Ok(HSTRING::new());
            }
            Ok(HSTRING::from_wide(info.pPortName.as_wide()))
        })();
        let _ = ClosePrinter(handle);
        port
    }
}

fn supported_paper(printer: &str, [width, height]: [f64; 2]) -> Res<[f64; 2]> {
    if !printer_names()?.iter().any(|name| name == printer) {
        return Err("This printer is no longer installed. Choose another printer.".into());
    }
    let printer = HSTRING::from(printer);
    let port = printer_port(&printer).map_err(e)?;
    // DC_PAPERSIZE supplies portrait dimensions in tenths of a millimetre.
    // Match either order for drivers that list Ledger as a landscape form.
    unsafe {
        let count = DeviceCapabilitiesW(&printer, &port, DC_PAPERSIZE, None, None);
        if count <= 0 {
            return Err("Windows could not read the paper sizes for this printer.".into());
        }
        let mut sizes = vec![POINT::default(); count as usize];
        let data = PWSTR(sizes.as_mut_ptr().cast());
        let count = DeviceCapabilitiesW(&printer, &port, DC_PAPERSIZE, Some(data), None);
        if count <= 0 {
            return Err("Windows could not read the paper sizes for this printer.".into());
        }
        sizes.truncate(count as usize);
        return plan::matching_paper([width, height], &sizes.iter().map(|size| [size.x, size.y]).collect::<Vec<_>>());
    }
}

/// The only platform adapter: apply the complete plan, then verify sides before Print.
fn apply_settings(environment: ICoreWebView2Environment6, plan: &PrintSettings) -> Res<ICoreWebView2PrintSettings> {
    let (settings, actual) = unsafe { (|| -> windows::core::Result<_> {
        let settings = environment.CreatePrintSettings()?;
        let media = settings.cast::<ICoreWebView2PrintSettings2>()?;
        media.SetPrinterName(&HSTRING::from(plan.printer.as_str()))?;
        media.SetMediaSize(match plan.media { Media::Custom => COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM })?;
        settings.SetPageWidth(plan.page_size[0])?;
        settings.SetPageHeight(plan.page_size[1])?;
        settings.SetOrientation(match plan.orientation {
            Orientation::Portrait => COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
            Orientation::Landscape => COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
        })?;
        settings.SetScaleFactor(plan.scale)?;
        settings.SetMarginTop(plan.margins[0])?;
        settings.SetMarginRight(plan.margins[1])?;
        settings.SetMarginBottom(plan.margins[2])?;
        settings.SetMarginLeft(plan.margins[3])?;
        settings.SetShouldPrintBackgrounds(plan.backgrounds)?;
        settings.SetShouldPrintHeaderAndFooter(plan.header_and_footer)?;
        media.SetCopies(plan.copies)?;
        media.SetPagesPerSide(plan.pages_per_side)?;
        media.SetColorMode(match plan.colour { Colour::Colour => COREWEBVIEW2_PRINT_COLOR_MODE_COLOR })?;
        media.SetCollation(match plan.collation { Collation::Collated => COREWEBVIEW2_PRINT_COLLATION_COLLATED })?;
        media.SetPageRanges(&HSTRING::from(plan.ranges.as_str()))?;
        media.SetDuplex(match plan.duplex {
            Duplex::OneSided => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
            Duplex::LongEdge => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
            Duplex::ShortEdge => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
        })?;
        let mut actual = COREWEBVIEW2_PRINT_DUPLEX_DEFAULT;
        media.Duplex(&mut actual)?;
        Ok((settings, actual))
    })() }.map_err(|error| format!("Could not configure Windows printing. No job was sent: {error}"))?;
    let actual = match actual {
        COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED => Some(Duplex::OneSided),
        COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE => Some(Duplex::LongEdge),
        COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE => Some(Duplex::ShortEdge),
        _ => None,
    };
    plan::verify_duplex(plan.duplex, actual)?;
    Ok(settings)
}

fn submit(
    webview: PlatformWebview,
    plan: PrintSettings,
    completed: Sender<Res<()>>,
) -> Res<()> {
    // Tauri supplies the controller and environment on the WebView2 thread.
    unsafe {
        let printer = webview.controller().CoreWebView2().map_err(e)?.cast::<ICoreWebView2_16>().map_err(e)?;
        let environment = webview.environment().cast::<ICoreWebView2Environment6>().map_err(e)?;
        let settings = apply_settings(environment, &plan)?;
        let handler = PrintCompletedHandler::create(Box::new(move |error, status| {
            let result = match (error, status) {
                (Err(error), _) => Err(e(error)),
                (_, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok(()),
                (_, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => {
                    Err("The selected printer is unavailable.".into())
                }
                _ => Err("Windows could not send the sheets to the selected printer.".into()),
            };
            let _ = completed.try_send(result);
            Ok(())
        }));
        printer.Print(&settings, &handler).map_err(e)
    }
}

#[tauri::command]
pub(super) async fn windows_print_printers() -> Res<Printers> {
    spawn_blocking(|| {
        let names = printer_names()?;
        let capabilities = names.iter().map(|name| {
            let (duplex, duplex_reason) = match duplex_capability(name) {
                Ok(true) => (true, None),
                Ok(false) => (false, Some("This printer does not support two-sided printing.".into())),
                Err(reason) => (false, Some(reason)),
            };
            PrinterCapability { name: name.clone(), duplex, duplex_reason }
        }).collect();
        Ok(Printers { names, default_name: default_printer(), capabilities })
    })
    .await
    .map_err(e)?
}

#[tauri::command]
pub(super) async fn windows_print_document(window: WebviewWindow, job: PrintJob) -> Res<()> {
    if job.printer.is_empty() || job.printer.contains('\0') || !(1..=999).contains(&job.copies) {
        return Err("Choose a printer and enter a number of copies from 1 to 999.".into());
    }
    if !job.paper_mm.iter().all(|&mm| mm.is_finite() && mm > 0.0) {
        return Err("The sheet has an invalid paper size.".into());
    }
    let name = job.printer.clone();
    let paper = job.paper_mm;
    let plan = spawn_blocking(move || {
        let media = supported_paper(&name, paper)?;
        // Recheck the selected queue: capabilities may have changed since opening.
        let can_duplex = if job.duplex == "oneSided" { false } else { duplex_capability(&name)? };
        plan::build_settings(&name, paper, media, job.copies, &job.page_ranges, &job.duplex, can_duplex)
    })
        .await
        .map_err(e)??;

    let (sender, mut receiver) = channel(1);
    window
        .with_webview(move |webview| {
            if let Err(error) = submit(webview, plan, sender.clone()) {
                let _ = sender.try_send(Err(format!("Could not start Windows printing: {error}")));
            }
        })
        .map_err(e)?;
    receiver
        .recv()
        .await
        .ok_or_else(|| "Windows printing ended without a result.".to_owned())?
}
