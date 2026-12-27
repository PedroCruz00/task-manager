# task-manager

Tablero Kanban colaborativo en tiempo real. Se crea un tablero, se comparte un enlace y varias personas mueven tarjetas a la vez, sin registro y sin recargar.

![Tablero de demostración con tres personas conectadas; dos de ellas editan una tarjeta](docs/captura.png)

> **English summary.** Real-time collaborative Kanban board: React and TypeScript on the front end, Fastify and WebSocket on the back end, PostgreSQL for storage. The server orders every operation; clients apply changes optimistically, roll back on rejection, and recover missed events after a reconnect without repeating actions. The same pure rules run on both sides. It ships as one non-root container, with Docker Compose, GitHub Actions and Terraform for Azure (validated, never applied). Quick start: `docker compose up`, then open http://localhost:3000.

## Arrancarlo

Solo hace falta Docker:

```sh
docker compose up
```

Abre http://localhost:3000 en dos ventanas y entra en la demo desde ambas.

<details>
<summary>Desarrollo sin contenedor para la aplicación</summary>

Requiere Node 22.13 o posterior. El puerto 3000 debe estar libre.

```sh
npm ci
cp .env.example .env
docker compose up -d db
npm run dev               # http://localhost:5173
```

| Comando | Qué hace |
|---|---|
| `npm run lint` y `npm run typecheck` | Estilo y tipos |
| `npm test` | Unitarias: orden, conflictos y sesión del cliente |
| `npm run test:integration` | Contra un PostgreSQL real, en un contenedor temporal |
| `npm run test:e2e` | Playwright contra la imagen Docker (antes: `npx playwright install chromium`) |

Para repetir muchas veces las pruebas de extremo a extremo, arranca con `CREATE_BOARD_PER_MINUTE=1000 docker compose up`: el límite normal es de 10 tableros por minuto.

</details>

## Arquitectura

```mermaid
flowchart LR
  subgraph Navegador
    UI[Interfaz React] -->|operación| S[Sesión<br/>confirmado + pendiente]
    S -->|vista| UI
  end
  subgraph Contenedor único
    F[Fastify<br/>estáticos, API, /health]
    H[Sala por tablero<br/>cola, difusión, presencia]
    R[Reglas compartidas]
    H --> R
  end
  S <-->|WebSocket| H
  Navegador -->|HTTP| F
  H -->|una transacción por operación| P[(PostgreSQL)]
  F --> P
```

| Carpeta | Contenido |
|---|---|
| [`packages/shared`](packages/shared/src) | Esquemas Zod, orden de tarjetas, reglas y réplica optimista. Código puro |
| [`packages/server`](packages/server/src) | Fastify, WebSocket, acceso a datos y migraciones |
| [`packages/web`](packages/web/src) | Interfaz y sesión del cliente |
| [`infra`](infra) | Terraform para Azure |
| [`e2e`](e2e) | Pruebas con Playwright |

### Qué pasa al mover una tarjeta

```mermaid
sequenceDiagram
  participant A as Ana
  participant S as Servidor
  participant L as Luis
  A->>A: la mueve en pantalla (pendiente)
  A->>S: op {opId, "tarjeta 1 a Hecho, detrás de la 7"}
  Note over S: bloquea el tablero, comprueba el secreto,<br/>decide, guarda el evento con seq = 42
  S->>A: evento 42 (confirma y limpia la pendiente)
  S->>L: evento 42 (la tarjeta se mueve)
```

## Decisiones técnicas

### El servidor decide el orden

Cada operación bloquea la fila del tablero (`SELECT … FOR UPDATE`), se decide sobre el resultado de la anterior y recibe un número `seq` sin huecos. Todos los clientes aplican los mismos eventos en el mismo orden, así que acaban viendo lo mismo. Los tableros no se esperan entre sí.

- **Dos personas mueven la misma tarjeta:** gana la última que procesa el servidor. Es fácil de ver y de deshacer.
- **Dos personas editan el mismo texto:** la segunda edición se rechaza y su autor elige entre las dos versiones. Aquí «gana la última» borraría trabajo en silencio.
- **Mover y editar a la vez:** no chocan. La versión solo cuenta los cambios de texto.

*Descartado:* **CRDT (Yjs, Automerge)**, que brilla sin servidor central o en texto compartido letra a letra; aquí ya hay un servidor y añadiría peso y un formato opaco en la base. **Transformación operacional**, por complejidad sin beneficio en operaciones tan simples.

### Las reglas se escriben una vez

[`decide`](packages/shared/src/rules.ts) es una función pura que ejecutan los dos lados: el cliente para anticipar el resultado y el servidor para decidirlo. La interfaz optimista no puede divergir por tener otra versión de la lógica.

A cambio, el servidor carga el tablero completo en cada operación. Es asumible porque un tablero tiene como máximo 20 columnas y 500 tarjetas.

### Revertir es quitar, no deshacer

El cliente guarda por separado lo confirmado y lo pendiente, y pinta la suma. Si el servidor rechaza un cambio, se retira de la lista y se vuelve a calcular. *Descartado:* guardar operaciones inversas, que fallan cuando otra persona cambia algo entretanto.

### Orden con claves fraccionarias

La posición es un texto y entre dos claves siempre cabe otra: mover una tarjeta actualiza **una fila**, y [una prueba](packages/server/test/boards.test.ts) lo comprueba en PostgreSQL. El cliente envía la intención («detrás de la tarjeta 7») y el servidor calcula la clave con datos actuales.

*Descartado:* **enteros consecutivos**, que obligan a renumerar la columna; **decimales**, que agotan su precisión al insertar muchas veces en el mismo hueco.

### Reconectar sin perder ni repetir

Al volver, el cliente dice por qué `seq` iba, recibe lo que falta y reenvía lo pendiente con el mismo `opId`. Una restricción única en la base garantiza que cada `opId` se aplica una sola vez, aunque se perdiera solo la confirmación. Si los eventos ya se purgaron (a los 7 días), recibe el tablero completo.

### Seguridad

- **Enlace:** 128 bits aleatorios en el fragmento `#` de la URL, que el navegador no envía por HTTP. No aparece en los registros, y la base solo guarda su hash.
- **Acceso:** se comprueba en cada mensaje, no solo al conectar. En las escrituras, dentro de la misma transacción.
- **Entrada:** Zod valida todos los mensajes, con tamaño máximo de 32 KB.
- **Frecuencia:** 10 tableros por minuto e IP. En WebSocket, ráfagas de 40 mensajes y 20 por segundo; el exceso se frena para no romper el orden, y solo se corta a quien insiste.
- **Navegador:** CSP sin `unsafe-inline` ni `unsafe-eval`, y rechazo de WebSockets abiertos desde otras webs.
- **Contenedor:** imagen sin shell, usuario sin privilegios, sistema de archivos de solo lectura y sin capacidades de Linux.

## Despliegue en Azure

**Nunca se ha aplicado:** la configuración pasa `terraform validate`, pero no se han creado recursos. Usa Container Apps, PostgreSQL Flexible Server y Key Vault.

La contraseña de la base no queda en el estado de Terraform: es un valor efímero que se entrega por argumentos de solo escritura. La aplicación la lee de Key Vault con una identidad administrada.

### Coste estimado

Precios de lista de East US 2, sin impuestos, de la [API pública de Azure](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices), consultados el 27 de diciembre de 2026. Mes de 730 horas.

| Concepto | Cálculo | USD al mes |
|---|---|---|
| PostgreSQL B1ms | 0,017 × 730 h | 12,41 |
| Disco de 32 GB | 0,115 × 32 | 3,68 |
| Container Apps, apagada sin uso | dentro de la cuota gratuita hasta 200 h activas | 0 |
| **Total** | | **≈ 16** |

- **Siempre encendida** (`min_replicas = 1`): entre 4 y 14 USD más, según cuánto tiempo Azure la considere inactiva.
- **No incluido:** el tráfico de salida y las operaciones de Key Vault, que con poco uso deberían ser marginales.
- **Para no pagar nada:** `terraform destroy`.

### Pasos

Necesitas permiso para asignar roles en la suscripción (por ejemplo, Owner).

1. Sube el repositorio a GitHub. Al llegar a `main`, el flujo publica la imagen en GHCR; haz público el paquete.
2. `cd infra && cp terraform.tfvars.example terraform.tfvars`, y rellénalo.
3. `az login`, `terraform init` y `terraform plan`. Revisa el plan **antes** de `terraform apply`.

## Limitaciones conocidas

- **Una sola réplica.** La difusión y la presencia viven en memoria. Para escalar haría falta `LISTEN/NOTIFY` de PostgreSQL o Redis. Los datos ya lo soportan: el cerrojo está en la base.
- **Un solo nivel de permiso.** Quien tiene el enlace puede verlo, editarlo y borrarlo todo, y el enlace no se puede renovar.
- **Los nombres no se verifican.** Cualquiera puede ponerse el de otra persona.
- **Los cambios sin conexión viven en la pestaña.** Si se cierra antes de reconectar, se pierden. El máximo es de 150.
- **Los tableros abandonados no se borran.**
- **La demo es pública.** Hasta que se restablece, cada 30 minutos, cualquiera puede escribir en ella.
- **Las claves de orden crecen.** Tras 1000 inserciones seguidas miden 33 caracteres si son al final y 501 en el peor caso (`npx tsx scripts/key-growth.ts`). No hay compactación.
- **La red de la base en Azure.** Su cortafuegos admite cualquier servicio de Azure, también de otras suscripciones; la protegen TLS y una contraseña de 32 caracteres. Una red virtual lo cerraría, con más coste.
- **El apagado automático en Azure está sin probar.** Container Apps no cuenta los WebSockets abiertos, así que la pestaña visible hace una petición por minuto para mantenerla despierta. Si aun así se apaga, el cliente reconecta tras el arranque en frío.
- **Probado solo en Chromium.** Falta Safari, Firefox y lectores de pantalla reales; axe solo detecta una parte de los problemas de accesibilidad.
