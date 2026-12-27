import { BoardLink } from "@tm/shared";
import { z } from "zod";

/** localStorage puede faltar (modo privado, cookies bloqueadas); nada aquí es imprescindible. */
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Sin almacenamiento la aplicación funciona igual, solo que no recuerda.
  }
}

const NAMES = ["Colibrí", "Cóndor", "Jaguar", "Tapir", "Tucán", "Ocelote", "Delfín", "Garza"];

export function loadName(): string {
  const saved = read("name");
  if (saved) return saved;
  const animal = NAMES[Math.floor(Math.random() * NAMES.length)];
  const name = `${animal} ${10 + Math.floor(Math.random() * 90)}`;
  write("name", name);
  return name;
}
export const saveName = (name: string) => write("name", name);
export const saveTheme = (theme: "light" | "dark") => write("theme", theme);

const Recent = BoardLink.extend({ title: z.string() });
export type Recent = z.infer<typeof Recent>;

export function loadRecents(): Recent[] {
  try {
    return z.array(Recent).parse(JSON.parse(read("recents") ?? "[]"));
  } catch {
    return [];
  }
}
export function rememberBoard(board: Recent) {
  const others = loadRecents().filter((r) => r.id !== board.id);
  write("recents", JSON.stringify([board, ...others].slice(0, 8)));
}
export function forgetBoard(id: string) {
  write("recents", JSON.stringify(loadRecents().filter((r) => r.id !== id)));
}
