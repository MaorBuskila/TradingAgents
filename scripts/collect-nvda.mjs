// Host supplies read-only research and web connectors. Pass every exchange
// session after the snapshot through the latest completed session in order.
export async function collect(tools, sessions) {
  const urls = {
    "ChartExchange": "https://chartexchange.com/symbol/nasdaq-nvda/historical/",
    "Stock Analysis": "https://stockanalysis.com/stocks/nvda/history/",
    "Investing.com": "https://www.investing.com/equities/nvidia-corp-historical-data"
  };
  const web = tools.mcp__codex_apps__search_service_web_run;
  const response = await tools.mcp__codex_apps__tradingagents_get_research_packet({symbol:"NVDA"});
  const {symbol, asOf, expected, quarter, evidence} = JSON.parse(response.content[0].text);
  if (symbol !== "NVDA" || !sessions.length || sessions.at(-1) !== expected)
    throw Error("Check snapshot and session dates");
  const collection = {urls, errors: {}};
  async function read(name, args) {
    try {
      const result = await web(args);
      if (result.isError) throw Error("Unavailable");
      return result.content.map(x => x.text || "");
    } catch {
      collection.errors[name] = "Retrieval failed";
      return [];
    }
  }
  const labels = sessions.flatMap(d => [d, ...["numeric","2-digit"].map(day =>
    new Date(d).toLocaleDateString("en-US",{month:"short",day,year:"numeric",timeZone:"UTC"}))]);
  const pages = Object.fromEntries(await Promise.all(Object.entries(urls).map(async ([name,url]) => {
    const blocks = await read(name,{open:[{ref_id:url}], n_tokens:6500});
    return [name, blocks.join("\n").split("\n").filter(line =>
      labels.includes(line.split("|")[0].replace(/^L\d+:\s*/, "").trim()))];
  })));
  const offset = n => new Date(Date.parse(expected)+86400000*n).toISOString().slice(0,10);
  const news = await Promise.all(["NVDA NVIDIA stock", "US markets stocks close Reuters"].map(async query => {
    const q = query+" "+expected+" after:"+offset(-1)+" before:"+offset(1);
    const blocks = await read(query,{system2_search_query:[{q}], n_tokens:1500});
    return blocks.map(b=>b.split("\n")[0]).filter(l=>l.includes(expected) ||
      l.includes(expected.replaceAll("-","/"))).slice(0,4);
  }));
  collection.finishedAt = new Date().toISOString();
  return {packet:{symbol, asOf, expected, quarter, evidence}, sessions, pages, news, collection};
}
