/** Sign-in data, by the name of its file. Sienna never opens it, whatever leads there. */
export const isSecret = (file: string): boolean => /^\.(credentials|claude)\.json/i.test(file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1));
