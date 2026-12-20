import fs from "node:fs/promises";
const env = await fs.readFile("/srv/jarvis/shared/.env","utf8");
const f = (k) => (env.match(new RegExp("^"+k+"=(.*)$","m"))||[])[1];
const H = { authorization: "Bearer "+f("JARVIS_OWNER_TOKEN"), "content-type": "application/json" };
const j = async (p, o={}) => { const r = await fetch("http://127.0.0.1:3100"+p, Object.assign({headers:H}, o)); const t = await r.text(); try { return JSON.parse(t); } catch { return {raw:t.slice(0,200)}; } };
const out = { turns: [] };
const conv = await j("/v1/conversations", { method:"POST", body: JSON.stringify({ title:"harly wizard clean run", route_profile:"uncensored-local" }) });
const id = conv?.conversation?.id || conv?.id;
out.conversation = id;
async function turn(message, label) {
  const t0 = Date.now();
  const a = await j("/v1/chat", { method:"POST", body: JSON.stringify({ conversation_id: id, message, route_profile:"uncensored-local" }) });
  const topic = await j("/v1/teaching/pentest");
  out.turns.push({ label, ms: Date.now()-t0, provider: a?.providerUsed, text: String(a?.message?.content||"").replace(/\s+/g," ").slice(0,900), currentStep: topic?.topic?.currentStep, completed: topic?.topic?.completed });
}
await turn("Teach me pentest, step one.", "ask");
await turn("Redis, reachable from the internet, no authentication by default, so anyone can read and write its data. The fix is binding it to 127.0.0.1, a password, and a firewall rule.", "answer");
await fs.writeFile("/tmp/wizrun.json", JSON.stringify(out, null, 1));
await fetch("http://127.0.0.1:3100/v1/conversations/"+id, { method:"DELETE", headers:H }).catch(()=>null);
