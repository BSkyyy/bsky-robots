# 🦋 Bsky Tools

Centro de control + robots para crecer en Bluesky dando likes con cabeza.

- **Panel** (PWA instalable): selector de cuenta arriba, monitor con conversión (follow-back),
  ritmo con zona verde de seguridad, descubrir objetivos (+2k followers), y "Ejecutar ahora".
- **Robots** (GitHub Actions): uno por cuenta. Dan like a los seguidores de tus objetivos
  aplicando **relevancia por palabras**, saltando muertos/bots/quien ya te sigue, comprobando
  `viewer.like` para no repetir, con likes en **rango aleatorio** y frecuencia **con jitter**.
- **Supabase**: base de datos (cola, likes, conversión, métricas) + login del panel (RLS).

## Arquitectura

```
Panel (PWA)  ──login + lee/escribe──▶  Supabase (DB)  ◀──lee/escribe──  Robots (GitHub Actions)
                                                                              │ dan los likes
                                                                              ▼  Bluesky
```
Las contraseñas de Bluesky viven SOLO en el Secret `BSKY_ACCOUNTS` de GitHub. El panel nunca las ve.

## Secrets de GitHub (Settings → Secrets and variables → Actions)

| Secret | Qué es |
|---|---|
| `SUPABASE_URL` | URL del proyecto Supabase |
| `SUPABASE_SERVICE_KEY` | service_role key (NO la compartas) |
| `SUPABASE_OWNER_ID` | id del usuario dueño de los datos |
| `BSKY_ACCOUNTS` | JSON: `[{"handle":"cuenta.bsky.social","appPassword":"xxxx-xxxx-xxxx-xxxx"}]` |

> Recomendado: usa **App Passwords** de Bluesky (Settings → App Passwords), no tu contraseña principal.

## Base de datos

El esquema está en [supabase/schema.sql](supabase/schema.sql). Si recreas el proyecto, pégalo en el SQL Editor.

## Funciones del panel

- **Selector de cuenta** arriba: un toque cambia de robot; lo que ves es de esa cuenta.
- **Monitor**: likes totales, % que ya te sigue, objetivos con su conversión, feed "Te siguieron".
- **Descubrir**: cuenta semilla → seguidores +2k → encolar.
- **Ajustes**: ritmo con **zona verde** (te avisa si te pasas), relevancia (palabras de la bio),
  calidad (saltar bots/muertos/seguidores), tope diario, ventana horaria, **modo simulación**,
  y **botón de pánico** (parar todo).

## Uso responsable

Es para tus cuentas, vía la API oficial. Automatizar en masa puede chocar con las normas de la
plataforma: el panel te marca en verde el ritmo seguro: hazle caso. Empieza en **simulación**.
