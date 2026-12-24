/** One entry of a table, by a name that comes from a file: `constructor` is a name like any other. */
export const lookUp = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);
