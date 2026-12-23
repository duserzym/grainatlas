import { publishedAssemblyHost } from './published-assembly-host.ts';
const handle = publishedAssemblyHost((value, transfer = []) => self.postMessage(value, { transfer }));
self.onmessage = ({ data }) => handle(data);
