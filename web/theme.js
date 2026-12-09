// Apply the saved palette before the first paint, including on the lock screen.
try {
  if (localStorage.getItem("signtools-relay.theme") === "light") {
    document.documentElement.dataset.theme = "light";
    document.querySelector('meta[name="theme-color"]').content = "#f5f0e3";
  }
} catch {}
