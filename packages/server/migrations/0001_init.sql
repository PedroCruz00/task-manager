-- Up Migration

CREATE TABLE boards (
  id          uuid PRIMARY KEY,
  -- SHA-256 del secreto del enlace. Al ser 128 bits aleatorios no hace falta un hash lento.
  secret_hash bytea NOT NULL,
  title       text NOT NULL,
  -- Número del último evento. Su fila es también el cerrojo que ordena las operaciones.
  seq         bigint NOT NULL DEFAULT 0,
  is_demo     boolean NOT NULL DEFAULT false,
  reset_at    timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- COLLATE "C" compara por bytes, igual que `<` en JavaScript con claves ASCII.
-- Los id los genera el cliente (la interfaz optimista los necesita al instante), así que
-- solo son únicos dentro de su tablero: nadie puede chocar con los de otro ni sondearlos.
CREATE TABLE columns (
  id       uuid NOT NULL,
  board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  title    text NOT NULL,
  position text COLLATE "C" NOT NULL,
  PRIMARY KEY (board_id, id)
);

CREATE TABLE cards (
  id              uuid NOT NULL,
  board_id        uuid NOT NULL,
  column_id       uuid NOT NULL,
  title           text NOT NULL,
  description     text NOT NULL DEFAULT '',
  position        text COLLATE "C" NOT NULL,
  content_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (board_id, id),
  -- Clave compuesta: una tarjeta no puede apuntar a una columna de otro tablero.
  FOREIGN KEY (board_id, column_id) REFERENCES columns (board_id, id) ON DELETE CASCADE
);
CREATE INDEX cards_by_column ON cards (board_id, column_id);

CREATE TABLE board_events (
  board_id   uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  seq        bigint NOT NULL,
  op_id      uuid NOT NULL,
  change     jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, seq),
  -- Garantía final de que una operación reenviada no se aplica dos veces.
  UNIQUE (board_id, op_id)
);
CREATE INDEX board_events_by_age ON board_events (created_at);

-- Down Migration

DROP TABLE board_events, cards, columns, boards;
