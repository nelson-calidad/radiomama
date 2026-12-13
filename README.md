# Mi Radio Jujuy · v2

PWA de radio para uso familiar. Diseño original oscuro, blanco y champán suave. HTML, CSS y JavaScript sin bibliotecas externas. No requiere compilación.

## Abrir en VS Code
1. Descomprimir el ZIP y abrir la carpeta `mi-radio-jujuy`.
2. En la terminal ejecutar `python -m http.server 8000` (en Windows también `py -m http.server 8000`).
3. Abrir `http://localhost:8000`. No abrir index.html mediante file://.

## Publicar
GitHub Pages: https://nelson-calidad.github.io/radiomama/ . Publicar desde la rama `main`, carpeta raíz `/`, en Settings → Pages. Los cambios enviados a `main` se publican automáticamente. `.nojekyll` permite servir los archivos estáticos sin procesarlos con Jekyll. GitHub Pages no aplica el archivo `_headers`; esas cabeceras corresponden a Cloudflare Pages.

Para Cloudflare Pages: subir esta carpeta como raíz de un repositorio de GitHub; seleccionar framework None, sin comando de build, directorio de salida `.`. También se puede subir el contenido de la carpeta por Direct Upload. Conservar `_headers`. En Android abrir la URL HTTPS en Chrome y usar Instalar aplicación o Añadir a pantalla de inicio.

## Catálogo y señales
`data/radios.json` reúne 160 fichas de 23 localidades, a partir de los datos de la versión anterior y directorios públicos. No es un censo oficial ni una garantía de que todas tengan transmisión online. Las frecuencias alternativas deben corroborarse. Los iconos de las emisoras son identificadores tipográficos propios, no logos oficiales.

Fuentes de identificación: https://jujuy360.com/radios-de-jujuy/ ; https://tuningaradio.com/es/stations/argentina/provincia/jujuy/ ; https://www.raddios.com/Argentina/Jujuy ; https://play.google.com/store/apps/details?id=com.kredensir.vivajujuy

Los enlaces directos de la v1 se conservan; se sumaron Arias y Fiesta de https://gist.github.com/camammoli/21ce6e3ba07486bcd16a28cda967f0d9 . No se verificó audio real. El resto se intenta resolver por Radio Browser (https://www.radio-browser.info/) con filtros de país, provincia e identidad; si no hay coincidencia segura o compatible se muestra Señal no disponible. No se inventan URLs. Si el navegador bloquea el primer intento después de resolver una URL, volver a pulsar Escuchar. HLS requiere soporte nativo del navegador; no se añade reproductor externo en esta versión. Solo HTTPS. Para agregar señal directa editar el campo `url` de la emisora, preservando `id` para conservar favoritos. `query` es el nombre de búsqueda.

## Seguridad y funcionamiento
Sin registro, sin micrófono, cámara ni ubicación. Los favoritos y la última radio se guardan en localStorage. El audio y la búsqueda de señales realizan conexiones a servicios externos; pueden registrar IP y emitir su propia publicidad. CSP y Permissions-Policy en `_headers`. El service worker guarda la interfaz, no el audio; internet es necesario. No se garantiza reproducción con pantalla apagada: probar en el Android concreto, Bluetooth y ahorro de batería incluidos. Para publicar actualizaciones de la interfaz incrementar CACHE en sw.js.
