// Read the scalar fields emitted by the Mac app's Copy Service Config action.
// Keep the copied secret in the dialog and show the destination before pairing.
export function parseServiceConfig(text) {
  const sections = [];
  let seenSelfhosted = false;
  const values = {};
  const invalid = () => {
    throw Error(
      "Paste the builder.selfhosted block from Copy Service Config, including its URL and key.",
    );
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    const entry = line.trim();
    while (sections.length && sections.at(-1).indent >= indent) sections.pop();
    const section = /^([\w-]+):\s*(?:#.*)?$/.exec(entry);
    if (section) {
      sections.push({ name: section[1], indent });
      if (
        sections.length === 2 &&
        sections[0].name === "builder" &&
        section[1] === "selfhosted"
      ) {
        if (seenSelfhosted) invalid();
        seenSelfhosted = true;
      }
      continue;
    }
    if (
      sections.length !== 2 ||
      sections[0].name !== "builder" ||
      sections[1].name !== "selfhosted"
    )
      continue;
    const field = /^(url|key):\s*(.*)$/.exec(entry);
    if (!field) continue;
    const [, name, raw] = field;
    if (Object.hasOwn(values, name)) invalid();
    if (raw.startsWith("'")) {
      const match = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(raw);
      if (!match) invalid();
      values[name] = match[1].replaceAll("''", "'");
    } else if (raw.startsWith('"')) {
      const match = /^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(raw);
      if (!match) invalid();
      try {
        values[name] = JSON.parse(match[1]);
      } catch {
        invalid();
      }
    } else {
      values[name] = raw.replace(/\s+#.*$/, "").trim();
    }
  }
  if (!values.url || !values.key) invalid();
  let url;
  try {
    url = new URL(values.url);
  } catch {
    invalid();
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    invalid();
  return { name: url.hostname, url: values.url, key: values.key };
}
