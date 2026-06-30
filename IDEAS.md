# 🔍 Auditoría — funcionalidades extra y datos interesantes

Pensado sobre la arquitectura **panel (PWA) + robots (GitHub Actions) + Supabase (DB)**.
⭐ = lo que recomiendo de salida.

## Datos / métricas interesantes

- ⭐ **Tasa de follow-back por objetivo** — de la gente que likeamos, cuántos siguen ya al robot.
  Es *el* dato de oro: te dice qué audiencias convierten. Se calcula barriendo los seguidores del
  robot y cruzando con los DIDs likeados. (Vista `target_conversion` en el esquema.)
- ⭐ **Seguidores ganados** — guardamos el nº de seguidores del robot cada día (`bot_daily`) →
  curva de crecimiento y "cuántos seguidores nuevos desde que empezó cada robot".
- ⭐ **Likes por día / por hora** — gráfica de actividad (de `runs` + `likes`).
- **Ranking de objetivos** — ordenar la cola por % de follow-back para priorizar lo que funciona.
- **Coste/beneficio** — likes dados por cada follow-back conseguido (eficiencia por objetivo).
- **Detección de unfollows** — marcar si alguien que siguió luego dejó de seguir.
- **Solape entre robots** — avisar si los dos robots van a likear a la misma persona.
- **Proyección** — a este ritmo, cuándo terminará cada objetivo.

## Funcionalidades extra

- ⭐ **Multi-robot de verdad** — cada robot (cuenta) con su propia cola, ritmo y métricas, y el
  monitor los muestra como dos tarjetas/secciones claras.
- ⭐ **"Ejecutar ahora" sin token de GitHub** — el panel marca `run_requested_at` en la DB y el
  cron lo recoge en la siguiente pasada (≤30 min). Así el panel solo necesita Supabase.
- ⭐ **Comprobar follow-back bajo demanda** — botón "Actualizar conversión" que lanza el barrido.
- **Pausar/Reanudar cada robot** entero (no solo objetivos).
- **Lista de exclusión** — DIDs/handles que nunca quieres likear (p. ej. ya seguidos, marcas).
- **Tope diario por robot** — además del tope por pasada, un máximo al día.
- **Ventana horaria** — que solo dé likes entre, p. ej., 9:00 y 23:00 (parece más humano).
- **Solo likear posts recientes** — saltar a quien no postea hace > X días (followers muertos).
- **Resumen diario** — push/email con "hoy: X likes, Y follow-backs nuevos".
- **Modo simulación (dry-run)** — ver a quién likearía sin hacerlo, para probar.
- **Exportar a CSV** — likes y conversión, para tus análisis.

## Seguridad / robustez

- ⭐ **Supabase Auth** en el panel (login por email) → la anon key pública no expone tus datos (RLS).
- **Backoff inteligente** ante 429/errores (ya hay base; afinarlo por robot).
- **Rotación de App Password** sencilla (cambias el Secret, nada más).

## Plan por fases (propuesta)

1. **Base de datos + multi-robot** (Supabase) → monitor con los dos robots claros. *(esta fase)*
2. **Analítica de conversión** → follow-back por objetivo + seguidores ganados + gráficas.
3. **Extras de control** → exclusiones, tope diario, ventana horaria, dry-run.
4. **Avisos** → resumen diario por push/email.
