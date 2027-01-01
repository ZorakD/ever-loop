---
name: free-media-archive
description: "Encuentra fotografías reales de archivo con licencia comercial libre (CC0, Dominio Público, CC-BY y CC-BY-SA) en Wikimedia Commons y Openverse para usar como B-roll documental o referencia visual en Premiere Pro, registrando siempre autor, licencia y enlace."
---

# Archivo Visual Libre de Derechos (Wikimedia Commons y Openverse)

Usa esta guía cuando una pieza histórica, científica, cultural, tecnológica o de análisis se beneficie de **fotografías reales de archivo libres de reclamos de copyright** para apoyar el montaje en Premiere Pro (por ejemplo: presentaciones históricas de tecnología, arquitectura, experimentos reales, retratos históricos o lugares).

## Regla estricta de licencias permitidas

Solo recomienda o descarga imágenes cuya licencia permita **uso comercial y modificación (recorte, zoom, corrección de color en edición)**:
- **Permitidas:** `CC0`, `Public Domain` (`PD` / `PDM`), `CC BY` y `CC BY-SA` (cualquier versión).
- **Prohibidas:** cualquier licencia con cláusula `NC` (*Non-Commercial*) o `ND` (*No-Derivatives*), imágenes con copyright editorial cerrado (Getty, AP, Reuters) o capturas sin licencia verificable.

## Cómo buscar desde el Investigador (`web_fetch`)

Puedes consultar directamente las APIs públicas JSON con `web_fetch`:

1. **Wikimedia Commons (ideal para historia, tecnología, ciencia, lugares y personajes públicos):**
   ```text
   https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch=filetype:bitmap+TERMINO&gsrlimit=10&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1920
   ```
   - Revisa `imageinfo[0].extmetadata.LicenseShortName.value` (confirma que sea `CC0`, `Public domain`, `CC BY` o `CC BY-SA`).
   - Toma `thumburl` (1920px lista para edición 1080p/4K), `descriptionurl` y `Artist.value`.

2. **Openverse (respaldo amplio de fotografía CC0 / CC-BY):**
   ```text
   https://api.openverse.org/v1/images/?q=TERMINO&license=cc0,pdm,by,by-sa&license_type=commercial&page_size=8
   ```
   - Toma `url`, `foreign_landing_url`, `creator` y `license` + `license_version`.

## Cómo entregar el material en el dossier (`/research/<slug>.md`)

Cuando el tema amerite apoyo visual de archivo, añade al final del dossier una subsección breve **`## Archivo visual libre sugerido para B-roll (CC0 / CC-BY)`** con 2 a 4 opciones verificadas:
- **Qué muestra la foto y en qué punto del relato sirve.**
- **Enlace directo a la página oficial de origen** (`commons.wikimedia.org` u origen en Openverse).
- **Línea exacta de atribución lista para copiar en la descripción de YouTube** (si es `CC BY` o `CC BY-SA`; si es `CC0` o `Dominio Público`, indícalo como `Sin atribución obligatoria`).
