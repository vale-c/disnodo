import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:net';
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
    'finds the ports a process group opened, but not one it inherited from the runtime',
    async () => {
      const listener = spawn(
        process.execPath,
        [
          '-e',
          "require('node:net').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port); })",
        ],
        { detached: true, stdio: ['ignore', 'pipe', 'inherit'] },
      );
      // The runtime's own listening socket, handed to a child the way an fd without CLOEXEC leaks.
      const server = createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const inherited = spawn('sleep', ['30'], {
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore', handleFd(server)],
      });
      try {
        const [line] = (await once(listener.stdout, 'data')) as [Buffer];
        const port = Number(line.toString().trim());
        expect(await ownedListeners(groupOf(listener))).toEqual([{ port, host: '127.0.0.1' }]);
        expect(await ownedListeners(groupOf(inherited))).toEqual([]);
        // A group with no processes holds nothing.
        expect(await ownedListeners(2 ** 22 + 17)).toEqual([]);
      } finally {
        listener.kill('SIGKILL');
        inherited.kill('SIGKILL');
        server.close();
      }
    },
  );
});

/** A detached child leads its own process group. */
function groupOf(child: ChildProcess): number {
  if (child.pid === undefined) throw new Error('not spawned');
  return child.pid;
}

/** The listening socket's descriptor, which Node keeps on the server's internal handle. */
function handleFd(server: Server): number {
  return (server as unknown as { _handle: { fd: number } })._handle.fd;
}
