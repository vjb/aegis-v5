import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const { stdout } = await promisify(execFile)(
            'docker',
            ['inspect', '--format={{.State.Running}}', 'aegis-oracle-node'],
            { timeout: 3000 },
        );
        return Response.json({ running: stdout.trim() === 'true' });
    } catch {
        return Response.json({ running: false });
    }
}
