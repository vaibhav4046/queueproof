// TEST AND DEMO ONLY. Loaded with `node --import` into the server process. It sends the
// calls for the real provider hosts to the local fake. The product code does not change,
// and its URL checks stay as they are.
const fake = process.env.QUEUEPROOF_FAKE_PROVIDERS;
if (!fake || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fake)) {
  throw new Error("preload.mjs needs QUEUEPROOF_FAKE_PROVIDERS=http://127.0.0.1:<port>.");
}
const HOSTS = new Set(["api.hydradb.com", "api.linear.app", "simulated.supabase.co", "simulated.model.example"]);
const realFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!HOSTS.has(url.hostname)) return realFetch(input, init);
  const target = `${fake}/${url.hostname}${url.pathname}${url.search}`;
  return realFetch(input instanceof Request ? new Request(target, input) : target, init);
};
