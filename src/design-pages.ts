/** One page of a Design JSX source: its name, or null when the source has no page markers. */
export interface DesignSection {
  name: string | null;
  source: string;
}

const MARKER = /^\s*\/\/\s*page\s*:(.*)$/;

/**
 * Split a Design JSX source at its `// page: Name` lines. A source with no marker is one unnamed page.
 * @param source the Design JSX source.
 * @returns the pages in source order.
 * @throws Error when layers sit before the first marker, a page is empty, a name is blank, or two pages share a name.
 */
export function splitDesignPages(source: string): DesignSection[] {
  const blocks: Array<{ name: string | null; lines: string[] }> = [{ name: null, lines: [] }];
  for (const line of source.split('\n')) {
    const marker = MARKER.exec(line.trimEnd());
    if (marker === null) {
      blocks[blocks.length - 1]?.lines.push(line);
      continue;
    }
    const name = (marker[1] ?? '').trim();
    if (name === '') throw new Error('A page marker needs a name after "// page: ".');
    blocks.push({ name, lines: [] });
  }
  if (blocks.length === 1) return [{ name: null, source }];
  const [preamble, ...pages] = blocks;
  if (preamble !== undefined && preamble.lines.some((line) => line.trim() !== '')) {
    throw new Error('Put the layers after a "// page: Name" line, not before the first one.');
  }
  const names = new Set<string>();
  return pages.map((block) => {
    const name = block.name ?? '';
    const body = block.lines.join('\n');
    if (body.trim() === '') throw new Error('Page "' + name + '" has no layers.');
    if (names.has(name)) throw new Error('Two pages are named "' + name + '".');
    names.add(name);
    return { name, source: body };
  });
}

/**
 * Join pages back into one source. An unnamed page is written as it is, so a single-page source stays unmarked.
 * @param sections the pages in order.
 * @returns the Design JSX source.
 */
export function joinDesignPages(sections: readonly DesignSection[]): string {
  return sections.map((section) => (section.name === null ? section.source : '// page: ' + section.name + '\n' + section.source)).join('\n\n');
}
