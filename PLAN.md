# 🛠️ Plan de construcción

## Arquitectura
- **Supabase** — base de datos ([supabase/schema.sql](supabase/schema.sql)) + login del panel (Auth + RLS).
- **GitHub Actions** — los robots (uno por cuenta). Secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `BSKY_ACCOUNTS` (JSON con handle+appPassword de cada robot).
- **GitHub Pages** — aloja el panel (PWA).
- El panel solo habla con Supabase. "Ejecutar ahora" pone una señal en la DB que el robot recoge.

## Alcance acordado (todo)
- ✅ Likes en rango aleatorio (40–50) y frecuencia con jitter (cada hora ±15 min).
- ✅ Comprobar `viewer.like` antes de cada like (no repetir).
- 🎯 Filtro de relevancia: lista larga de palabras; si la bio/post contiene alguna → like.
- 🧠 Auto-prioridad: más presupuesto a los objetivos que mejor convierten.
- 🔔 Feed "Te siguieron" + métrica de follow-back por objetivo y robot.
- 🧹 Saltar muertos / bots / quien ya te sigue.
- 📊 Conversión + seguidores ganados + gráficas (series en `bot_daily`).
- 🛡️ Control fino: lista de exclusión, tope diario, ventana horaria.
- 🤖 Warm-up (arranque suave), medidor de límite + botón de pánico, no solapar robots.
- 🔎 Lookalikes: sugerir objetivos parecidos.

## Estado
- ✅ **Hecho y probado**: esquema completo de la DB; lógica de decisión del robot
  ([lib/strategy.js](lib/strategy.js), 20/20 tests en [scripts/test-strategy.mjs](scripts/test-strategy.mjs));
  rango + jitter en el motor.
- ⏭️ **Siguiente (necesita el proyecto Supabase creado)**:
  1. Cliente Supabase (REST) para robot y panel.
  2. Robot multi-cuenta: lee bots/targets de la DB, aplica `strategy`, escribe likes/runs.
  3. Job de follow-back (barre seguidores del robot, marca conversiones) + snapshot diario.
  4. Panel: login Supabase, monitor de los 2 robots, Ajustes por robot (incl. palabras clave,
     exclusiones, tope diario, ventana), analítica (conversión, gráficas, feed "Te siguieron"),
     lookalikes, botón de pánico.
  5. Publicar en GitHub (repo `nilcaste/bsky-tools` + Pages + Action) — al final, como pediste.

## Lo que necesito de ti (una vez)
Crear el proyecto Supabase y pasarme **Project URL** + **anon key** (públicas, seguras).
La **service key** y los **BSKY_ACCOUNTS** los pondrás tú como Secrets de GitHub al publicar.
