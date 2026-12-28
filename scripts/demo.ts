/**
 * The checker's own code on four made-up cases, offline: node scripts/demo.ts
 *
 * The tokens, the GoPlus answers and the AI answers are samples written for this demo. No model or
 * service is called, so this shows what the checker does with answers, not how good they are.
 */
import { goPlusRisk, MAX_SOURCE_CHARS, reviewSource, RISK, type AskModel } from "../cre-node/risk.ts";
import { SAMPLE_TOKENS } from "../cre-node/sample-tokens.ts";

const answers = (flags: string[], reasoning: string): AskModel => () => {
    const keys = ["obfuscatedTax", "privilegeEscalation", "externalCallRisk", "logicBomb"];
    const verdict = { ...Object.fromEntries(keys.map((key) => [key, flags.includes(key)])), reasoning };
    return { statusCode: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }] }) };
};
const seesNothing = answers([], "Sample answer: a plain token.");
const seesOwnerControl = answers(["privilegeEscalation"], "Sample answer: only approved wallets can sell.");
const isDown: AskModel = () => ({ statusCode: 503, body: "" });

const clean = SAMPLE_TOKENS["0x46d40e0abda0814bb0cb323b2bb85a129d00b0ac"];
const honeypot = SAMPLE_TOKENS["0x000000000000000000000000000000000000000b"];

function show(title: string, token: typeof clean, gpt: AskModel, llama: AskModel) {
    console.log(`\n${title}`);
    const models = [{ name: "GPT-4o", ask: gpt }, { name: "Llama-3", ask: llama }];
    const code =
        goPlusRisk(token.goplus) |
        reviewSource({ ...token, maxTax: 5 }, models, (line) => console.log(`   ${line}`));
    const risks = Object.entries(RISK).filter(([, bit]) => code & bit).map(([name]) => name);
    console.log(`   Risk code ${code}: ${code === 0 ? "may trade once" : `blocked (${risks.join(", ")})`}`);
}

console.log("Sample data only. No network, keys or AI models are used.");
show("1. A plain token", clean, seesNothing, seesNothing);
show("2. A token only its owner can sell; one model misses it", honeypot, seesNothing, seesOwnerControl);
show("3. The plain token again, but one model is down", clean, seesNothing, isDown);
const padded = { ...clean, source: clean.source + "/".repeat(MAX_SOURCE_CHARS) };
show("4. The plain token with source too long to send whole", padded, seesNothing, seesNothing);
