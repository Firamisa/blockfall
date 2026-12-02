(() => {
  const m = window.__monitor;
  if(!m) return "no-monitor";
  return JSON.stringify({ samples: m.samples, events: m.events.slice(-24) });
})()
