import { z } from "zod";

export const LIMITS = {
  title: 200,
  description: 5000,
  personName: 40,
  columns: 20,
  cards: 500,
  messageBytes: 32 * 1024,
} as const;

/**
 * PostgreSQL no admite U+0000 en `text`, ni sustitutos UTF-16 sueltos en `jsonb`.
 * Se sanean aquí para que un texto raro no acabe en un error 500.
 */
const clean = (s: string) => s.replaceAll("\u0000", "").toWellFormed();
const text = z.string().transform(clean);

export const Id = z.uuid();
export const Title = text.pipe(z.string().trim().min(1).max(LIMITS.title));
export const Description = text.pipe(z.string().max(LIMITS.description));
export const PersonName = text.pipe(z.string().trim().min(1).max(LIMITS.personName));
/** 128 bits en base64url. */
export const Secret = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const Position = z.string().min(1);

export const Column = z.object({ id: Id, title: z.string(), position: Position });
export type Column = z.infer<typeof Column>;

export const Card = z.object({
  id: Id,
  columnId: Id,
  title: z.string(),
  description: z.string(),
  position: Position,
  /** Sube solo al cambiar el texto, no al mover: mover nunca invalida una edición. */
  contentVersion: z.int().positive(),
});
export type Card = z.infer<typeof Card>;

export const Board = z.object({
  id: Id,
  title: z.string(),
  isDemo: z.boolean(),
  columns: z.record(z.string(), Column),
  cards: z.record(z.string(), Card),
});
export type Board = z.infer<typeof Board>;
