import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ownedListeners, parseTcpTable } from './listeners';

const header =
  '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
const row = (local: string, state: string, inode: string) =>
  `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0`;

describe('listening sockets', () => {
  it('keeps listeners reachable on loopback, with the address that reaches them', () => {
    const v4 = [
      header,
      row('0100007F:4E20', '0A', '11'), // 127.0.0.1:20000
      row('00000000:1435', '0A', '12'), // 0.0.0.0:5173
      row('0100007F:4E21', '01', '13'), // established, not listening
      row('0101A8C0:0050', '0A', '14'), // 192.168.1.1:80, not loopback
    ].join('\n');
    expect(parseTcpTable(v4, 4)).toEqual([
      { inode: '11', listener: { port: 20_000, host: '127.0.0.1' } },
      { inode: '12', listener: { port: 5173, host: '127.0.0.1' } },
    ]);
    const v6 = [
      header,
      row('00000000000000000000000001000000:1435', '0A', '21'), // [::1]:5173
      row('00000000000000000000000000000000:0BB8', '0A', '22'), // [::]:3000
      row('0000000000000000FFFF00000100007F:1F90', '0A', '23'), // ::ffff:127.0.0.1:8080
    ].join('\n');
    expect(parseTcpTable(v6, 6)).toEqual([
      { inode: '21', listener: { port: 5173, host: '::1' } },
      { inode: '22', listener: { port: 3000, host: '::1' } },
      { inode: '23', listener: { port: 8080, host: '127.0.0.1' } },
    ]);
  });

  it.runIf(process.platform === 'linux')(
    'finds the ports this process group listens on',
    async () => {
      const server = createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      try {
        const stat = await readFile('/proc/self/stat', 'utf8');
        const own = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
        expect(await ownedListeners(own)).toContainEqual({ port, host: '127.0.0.1' });
        // A group with no processes holds nothing.
        expect(await ownedListeners(2 ** 22 + 17)).toEqual([]);
      } finally {
        server.close();
      }
    },
  );
});
