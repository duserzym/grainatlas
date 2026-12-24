import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalPrintPage as canon} from './print-page-canonical.ts';
test('page invariant ignores picture URLs/metadata and wrapper transforms, preserving every painted primitive',()=>{
 const engine='<svg><g transform="translate(10 20)"><image x="1" y="2" width="30" height="20" href="grainatlas-band:0"/><text x="2" y="4">Invented 001</text><circle data-spot-marker="spot" cx="3" cy="6" r="1"/></g></svg>';
 const shown='<svg><g transform="matrix(1 0 0 1 10 20)"><g transform="translate(7 8)"><g transform="translate(-7 -8)"><image x="1" y="2" width="30" height="20" href="blob:invented" data-screen-image="grainatlas-band:0" data-source-width="1600" style="image-rendering:auto"/><text x="2" y="4">Invented 001</text><circle data-spot-marker="spot" cx="3" cy="6" r="1"/></g></g></g></svg>';
 assert.equal(canon(shown),canon(engine));
 assert.equal(canon(shown.replace('href="blob:invented"','xmlns:ns1="http://www.w3.org/1999/xlink" ns1:href="blob:invented"')),canon(engine),'XMLSerializer may choose a different picture URL namespace prefix');
 for(const changed of [engine.replace('001','002'),engine.replace('width="30"','width="31"'),engine.replace('cy="6"','cy="7"'),engine.replace('translate(10 20)','translate(10 21)'),engine.replace('<circle','<ellipse')])assert.notEqual(canon(changed),canon(engine));
});
test('page invariant includes clip/mask geometry, text styles, colours and spot names',()=>{
 const svg='<svg><defs><clipPath id="clip001"><rect width="3" height="4"/></clipPath></defs><g fill="#008000" clip-path="url(#clip001)"><text font-size="3.5" data-spot-label="spot">Invented 001</text></g></svg>';
 assert.equal(canon(svg.replaceAll('clip001','clip018')),canon(svg),'eager and on-demand resource ids can differ with identical definitions and references');
 assert.notEqual(canon(svg.replace('url(#clip001)','url(#missing)')),canon(svg),'a broken resource reference must still fail');
 for(const changed of [svg.replace('width="3"','width="2"'),svg.replace('#008000','#080000'),svg.replace('3.5','4'),svg.replace('001</text>','002</text>')])assert.notEqual(canon(changed),canon(svg));
 assert.throws(()=>canon('<svg><g></svg>'),/nesting/);
 assert.notEqual(canon('<svg viewBox="0 0 210 297"/>'),canon('<svg viewBox="0 0 297 210"/>'),'empty paper geometry is still part of the invariant');
});
