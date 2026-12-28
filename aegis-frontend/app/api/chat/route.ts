import { formatEther } from 'viem';
import { listAgents } from '@/lib/agents';
import { toLogEntries } from '@/lib/log';
import { checkLocalPost, connect, errorMessage, failed, loadEnv, recentEvents } from '@/lib/module';
import { RISK_BITS, riskNames } from '@/lib/risks';

export const dynamic = 'force-dynamic';

const NO_CHAIN_STATE = 'UNAVAILABLE. The contract could not be read. Say so, and give no balances, agents or results.';

async function chainState(): Promise<string> {
    const connection = connect();
    const { account, module, publicClient } = connection;
    const [funds, mask, config, agents, events] = await Promise.all([
        publicClient.getBalance({ address: module.address }),
        publicClient.readContract({ ...module, functionName: 'riskMask' }),
        publicClient.readContract({ ...module, functionName: 'firewallConfig' }),
        listAgents(connection),
        recentEvents(connection),
    ]);
    const agentLines = agents.map(
        (agent) => `- ${agent.address}: ${agent.active ? `${agent.budgetEth} ETH left` : 'no budget'}`,
    );
    const eventLines = toLogEntries(events)
        .slice(0, 12)
        .map(({ kind, token, agent, risks }) => `- ${kind}: ${token} for ${agent}. Risks: ${risks.join(', ') || 'none'}`);
    return [
        `Owner: ${account.address}`,
        `Module: ${module.address}, holding ${formatEther(funds)} ETH`,
        `Risks that block a trade: ${riskNames(mask).join(', ')}`,
        `Settings sent to the checker: ${config}`,
        `Agents subscribed recently:\n${agentLines.join('\n') || '- none'}`,
        `Recent events, newest first:\n${eventLines.join('\n') || '- none'}`,
    ].join('\n');
}

const systemPrompt = (state: string) => `You are Aegis, the assistant on the dashboard of a token checker for AI trading agents.

How it works: an agent asks for a token to be checked. GoPlus is asked about the token, and GPT-4o and Llama-3 read its source code. Any one of them can add a risk. The contract then allows or refuses one trade, and takes it from the agent's budget. Trades are simulated and the checker runs in simulation.

The risks are:
${RISK_BITS.map((risk) => `- ${risk.name}: ${risk.about}`).join('\n')}

Only the owner can change the rules or budgets. You can't do anything yourself: you only explain.

CONTRACT STATE (Base Sepolia test network):
${state}

Use only the state above for facts about agents, budgets, funds and results. If something isn't there, say you don't know. Be short and plain.`;

export async function POST(request: Request) {
    const refused = checkLocalPost(request);
    if (refused) return refused;
    try {
        const { messages } = await request.json();
        const key = loadEnv().OPENAI_API_KEY;
        if (!key) return Response.json({ error: 'Set OPENAI_API_KEY in .env' }, { status: 500 });

        const state = await Promise.race([
            chainState().catch((error) => {
                console.error('Could not read the contract:', errorMessage(error));
                return NO_CHAIN_STATE;
            }),
            new Promise<string>((resolve) => setTimeout(() => resolve(NO_CHAIN_STATE), 15_000)),
        ]);

        const reply = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'gpt-4o',
                messages: [{ role: 'system', content: systemPrompt(state) }, ...messages],
                max_tokens: 600,
                temperature: 0.2,
            }),
        });
        if (!reply.ok) return Response.json({ error: `OpenAI answered with HTTP ${reply.status}` }, { status: 502 });
        const body = await reply.json();
        return Response.json({ text: body.choices[0].message.content });
    } catch (error) {
        return failed(error);
    }
}
