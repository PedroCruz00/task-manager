import { z } from "zod";
import { Board, Card, Column, Description, Id, PersonName, Secret, Title } from "./model.ts";

/* ---------- Operaciones: la intención de una persona ---------- */

export const Op = z.discriminatedUnion("type", [
  z.object({ type: z.literal("board.rename"), title: Title }),
  z.object({ type: z.literal("board.delete") }),
  z.object({ type: z.literal("column.create"), columnId: Id, title: Title }),
  z.object({ type: z.literal("column.rename"), columnId: Id, title: Title }),
  z.object({ type: z.literal("column.move"), columnId: Id, afterColumnId: Id.nullable() }),
  z.object({ type: z.literal("column.delete"), columnId: Id }),
  z.object({ type: z.literal("card.create"), cardId: Id, columnId: Id, title: Title }),
  z.object({
    type: z.literal("card.edit"),
    cardId: Id,
    baseVersion: z.int().positive(),
    title: Title,
    description: Description,
  }),
  z.object({
    type: z.literal("card.move"),
    cardId: Id,
    toColumnId: Id,
    /** Se envía el ancla, no una posición: el servidor calcula la clave con datos actuales. */
    afterCardId: Id.nullable(),
  }),
  z.object({ type: z.literal("card.delete"), cardId: Id }),
]);
export type Op = z.infer<typeof Op>;

/* ---------- Cambios: el resultado, ya resuelto por el servidor ---------- */

export const Change = z.discriminatedUnion("type", [
  z.object({ type: z.literal("board.renamed"), title: z.string() }),
  z.object({ type: z.literal("board.deleted") }),
  z.object({ type: z.literal("column.created"), column: Column }),
  z.object({ type: z.literal("column.renamed"), columnId: Id, title: z.string() }),
  z.object({ type: z.literal("column.moved"), columnId: Id, position: z.string() }),
  z.object({ type: z.literal("column.deleted"), columnId: Id }),
  z.object({ type: z.literal("card.created"), card: Card }),
  z.object({
    type: z.literal("card.edited"),
    cardId: Id,
    title: z.string(),
    description: z.string(),
    contentVersion: z.int().positive(),
  }),
  z.object({
    type: z.literal("card.moved"),
    cardId: Id,
    columnId: Id,
    position: z.string(),
  }),
  z.object({ type: z.literal("card.deleted"), cardId: Id }),
]);
export type Change = z.infer<typeof Change>;

export const BoardEvent = z.object({
  seq: z.int().positive(),
  opId: Id,
  /** Conexión que lo originó, para pintarlo con su color. Falta en eventos recuperados. */
  by: Id.optional(),
  change: Change,
});
export type BoardEvent = z.infer<typeof BoardEvent>;

/* ---------- Mensajes ---------- */

export const RejectReason = z.enum(["not_found", "stale", "limit", "invalid"]);
export type RejectReason = z.infer<typeof RejectReason>;

export const PersonColor = z.int().min(0).max(7);
export const Person = z.object({
  connectionId: Id,
  name: z.string(),
  color: PersonColor,
  editingCardId: Id.nullable(),
});
export type Person = z.infer<typeof Person>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    boardId: Id,
    secret: Secret,
    lastSeq: z.int().nonnegative().nullable(),
    name: PersonName,
  }),
  z.object({ type: z.literal("op"), opId: Id, op: Op }),
  z.object({
    type: z.literal("presence"),
    name: PersonName,
    editingCardId: Id.nullable(),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("welcome"), connectionId: Id }),
  z.object({ type: z.literal("snapshot"), seq: z.int().nonnegative(), board: Board }),
  z.object({ type: z.literal("events"), events: z.array(BoardEvent) }),
  z.object({ type: z.literal("reject"), opId: Id, reason: RejectReason }),
  z.object({ type: z.literal("presence"), people: z.array(Person) }),
  z.object({ type: z.literal("heartbeat"), seq: z.int().nonnegative() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

/** Códigos de cierre propios (rango 4000-4999 reservado a aplicaciones). */
export const CLOSE = {
  invalidMessage: 4400,
  noAccess: 4404,
  helloTimeout: 4408,
  boardDeleted: 4410,
  rateLimited: 4429,
} as const;

/* ---------- HTTP ---------- */

export const CreateBoardRequest = z.object({ title: Title });
export const BoardLink = z.object({ id: Id, secret: Secret });
export type BoardLink = z.infer<typeof BoardLink>;
