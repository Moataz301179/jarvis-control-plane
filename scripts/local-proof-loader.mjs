export async function resolve(specifier, context, nextResolve) {
  if (process.env.JARVIS_LOCAL_PROOF_DB === '1' && specifier.endsWith('lib/db.js')) {
    return { url: new URL('./local-proof-db.mjs', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
