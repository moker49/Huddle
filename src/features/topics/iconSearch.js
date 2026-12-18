export function searchIcons(names, termsByName, query) {
  const text = query.trim().toLocaleLowerCase();
  if (!text) return names;
  return names.map((name) => {
    const terms = termsByName[name] || [];
    let rank;
    if (name === text) rank = 0;
    else if (name.startsWith(text)) rank = 1;
    else if (terms.some((term) => term === text || term.startsWith(text))) rank = 2;
    else if (name.includes(text) || terms.some((term) => term.includes(text))) rank = 3;
    return { name, rank };
  }).filter((entry) => entry.rank !== undefined)
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .map((entry) => entry.name);
}
