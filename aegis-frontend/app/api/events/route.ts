import { toLogEntries } from '@/lib/log';
import { connect, failed, recentEvents } from '@/lib/module';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        return Response.json({ entries: toLogEntries(await recentEvents(connect())).slice(0, 50) });
    } catch (error) {
        return failed(error);
    }
}
