# Mapa KMZ: app Android para ver KMZ y coordenadas

Es una app de mapas para trabajo de campo, al estilo de AlpineQuest:

- Abre archivos **KMZ/KML** con imágenes georreferenciadas (GroundOverlay, incluida la rotación y `gx:LatLonQuad`), además de puntos, líneas y polígonos.
- Muestra las **coordenadas** del centro de la pantalla en UTM WGS84, grados decimales o grados-minutos-segundos. Toca la barra superior para cambiar de formato. La zona UTM puede ser automática o fija (17, 18 o 19).
- Al tocar el mapa ves las coordenadas de ese punto, y puedes copiarlas o guardarlas.
- **Regla**: mide la distancia de uno o varios tramos sobre el elipsoide WGS84, con el rumbo de cada tramo y la coordenada final. Puede empezar en tu posición GPS y guardar el punto final.
- **Elevación de los KMZ**: lee la cota de las coordenadas 3D, de atributos como ELEVATION, COTA, ALTITUD o Z (ExtendedData o tablas de ArcGIS/Global Mapper) o del nombre numérico de las curvas de nivel.
  - Al tocar un punto o una curva ves su elevación y la lista de atributos.
  - En las líneas 3D (senderos, tracks) se muestran el perfil de elevación, la cota mínima y máxima, cuánto sube y baja, y el largo.
  - En cualquier lugar del mapa, la elevación se **interpola entre las dos curvas más cercanas**: aparece bajo las coordenadas de la cruz y al tocar el mapa.
  - La regla calcula el desnivel y la pendiente entre el inicio y el final, y los puntos guardados conservan su elevación (columna elevacion_m en el CSV).
- **Polilíneas con distancias**: dibuja líneas con nombre y color. En el mapa se ven la distancia de cada tramo (desde zoom 14) y el largo total. Al tocarlas muestran los tramos con su rumbo, el inicio y el final en UTM, el desnivel y el perfil (si hay elevación del KMZ). Se pueden editar, copiar, borrar y exportar en KML/CSV.
- **Estructuras (dip / dip direction)**: coloca datos estructurales (estratificación, foliación, falla, diaclasa, veta, contacto) en la cruz, en tu GPS o en un Este/Norte escrito a mano. En el mapa aparecen con su símbolo orientado.
  - Calcula y guarda Este, Norte, zona, elevación, rumbo (regla de la mano derecha) y rumbo en cuadrantes.
  - **Proyección en profundidad**: con una profundidad vertical o una cota objetivo, calcula el Este, Norte y cota donde estará el plano, a lo largo del dip direction.
  - Exporta un CSV listo para Leapfrog (este, norte, elevación, dip, dip_direction).
- **GPS** con precisión, altitud, y distancia y rumbo desde tu posición hasta el centro.
- **Puntos** con nombre editable. Se exportan a KML o CSV en `Descargas/MapaKMZ`.
- **Ir a coordenada**, en UTM o en grados.
- Mapas base: satélite (Esri), topográficos (OpenTopoMap y Esri), calles (OSM), o ninguno.
- Los KMZ y los puntos quedan guardados en el teléfono para la próxima vez.
- Desde el administrador de archivos o WhatsApp puedes usar *Abrir con…* o *Compartir* → Mapa KMZ.

Los mapas base necesitan internet. **La imagen del KMZ funciona sin conexión.**

---

## Cómo obtener el APK

### Opción A: GitHub (gratis, sin instalar nada)

1. Crea una cuenta en https://github.com y luego un repositorio nuevo, por ejemplo `mapa-kmz`.
2. En el repositorio, entra a **Add file → Upload files** y arrastra **todo el contenido** de esta carpeta (no la carpeta en sí). Pulsa **Commit changes**.
3. Comprueba que se subió la carpeta `.github/workflows`. Algunas computadoras ocultan las carpetas que empiezan con punto. Si falta, ve a **Add file → Create new file**, escribe como nombre `.github/workflows/build-apk.yml`, pega el contenido de ese archivo y guarda.
4. Abre la pestaña **Actions**. La compilación *Compilar APK* empieza sola y tarda unos 3 a 5 minutos.
5. Cuando termine con ✓, entra a esa ejecución y descarga **MapaKMZ-apk** en *Artifacts*. Es un .zip con `MapaKMZ.apk` dentro.
6. Pasa el APK al celular, ábrelo y permite *Instalar apps desconocidas* cuando lo pida.

### Opción B: Android Studio

1. Instala Android Studio (https://developer.android.com/studio).
2. Ve a **File → Open** y elige esta carpeta. Espera a que termine la sincronización de Gradle.
3. Ve a **Build → Build App Bundle(s) / APK(s) → Build APK(s)**. El APK queda en `app/build/outputs/apk/debug/`.

---

## Estructura

- `app/src/main/assets/www/`: la interfaz (HTML, CSS y JS). Aquí se cambia casi todo.
- `app/src/main/java/.../MainActivity.java`: el contenedor Android (WebView, GPS, archivos, Descargas).
- `.github/workflows/build-apk.yml`: la compilación automática en GitHub.
- `ejemplos/prueba_rotada.kmz`: un KMZ de prueba (cerca de Lima, con la imagen rotada 25°).
- `ejemplos/curvas_prueba.kmz`: curvas de nivel, un sendero 3D y cotas, para probar la elevación.

El APK es de tipo *debug*: se puede instalar directamente, pero no está listo para Play Store. Para publicarlo hace falta firmarlo con una clave propia.

Librerías: Leaflet 1.9.4 (BSD-2) y JSZip 3.10.1 (MIT). Sus licencias están en `www/lib/`.
