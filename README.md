# PixLab

Editor de imágenes con filtros de color, transformaciones geométricas, convolución y sistema de partículas, implementado **desde cero** con manipulación directa de píxeles sobre HTML5 Canvas.

Proyecto final de la asignatura **Graficación por Computadora**, ESCOM (IPN), semestre agosto-diciembre 2026.

## Descripción

PixLab carga una imagen y aplica sobre ella operaciones de graficación por computadora calculadas píxel por píxel. No usa `ctx.filter`, ni `ctx.rotate`/`ctx.scale`, ni bibliotecas de procesamiento de imagen. Cada técnica recorre el arreglo `Uint8ClampedArray` de `ImageData` y recalcula los canales con su fórmula.

Las ediciones son **no destructivas**: la imagen original nunca se modifica. El resultado se recalcula desde ella aplicando una lista ordenada de operaciones, cada una de las cuales puede modificarse o quitarse en cualquier momento.

### Estado actual

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Carga por selector y arrastrar y soltar, lienzo de dos capas | Terminada |
| 2 | Filtros de color, pipeline no destructivo, previsualización en vivo | Terminada |
| 3 | Rotación, reflexión, escalado y recorte con matrices homogéneas | Pendiente |
| 4 | Convolución, detección de bordes con Sobel | Pendiente |
| 5 | Sistema de partículas | Pendiente |
| 6 | Deshacer y rehacer, histograma, exportación PNG/JPG | Pendiente |

### Técnicas implementadas

- **Filtros de color:** escala de grises (BT.601, BT.709 y promedio), sepia por matriz de color, negativo, brillo, contraste, umbralización, posterización y saturación mediante conversión RGB ↔ HSV.
- **Tablas de consulta (LUT)** en los filtros por canal: unas 3.6 veces más rápidas que el cálculo directo.
- **Pipeline no destructivo** con orden fijo por etapa (geométricas antes que las de color).

El fundamento matemático de cada técnica está en [docs/tecnicas.md](docs/tecnicas.md), y las pruebas y mediciones en [docs/pruebas.md](docs/pruebas.md).

## Tecnologías

| Capa | Tecnología |
|---|---|
| Lenguaje | JavaScript ES6+ con módulos nativos, sin transpilación |
| Gráficos | HTML5 Canvas 2D (`getImageData` / `putImageData`) |
| Interfaz | HTML5 y CSS3 (variables CSS, grid, flexbox, consultas de contenedor) |
| Control de versiones | Git y GitHub |

No tiene dependencias de producción ni requiere instalar paquetes.

## Integrante

- Eduardo García Alonso

## Instalación

Solo se necesita un navegador moderno (Chrome, Edge, Firefox o Safari recientes) y un servidor HTTP estático. Python 3 sirve para esto:

```bash
git clone <url-del-repositorio>
cd PixLab
```

## Ejecución

Los módulos ES de JavaScript no funcionan desde `file://`, así que el proyecto debe servirse por HTTP:

```bash
python -m http.server 8000
```

Después, abrir en el navegador:

- Aplicación: <http://localhost:8000>
- Pruebas unitarias: <http://localhost:8000/tests/>
- Mediciones de rendimiento: <http://localhost:8000/tests/benchmark.html>

Como alternativa, también sirve `npx vite` si se tiene Node.js instalado.

## Uso

1. Cargar una imagen con **Abrir imagen** o arrastrándola sobre el lienzo.
2. Ajustar brillo, contraste y saturación con los deslizadores. Umbral y posterización se activan con su casilla o al mover su deslizador.
3. Aplicar filtros directos (grises, sepia, negativo) con sus botones.
4. La sección **Operaciones** muestra la cadena en el orden en que se aplica. Cualquier operación se quita con ✕, y **Restablecer** vuelve a la imagen original.

## Evidencias visuales

*Pendiente: capturas antes y después de cada técnica, y comparativa de las tres variantes de escala de grises.*

## Atribución de recursos

- Las imágenes de prueba de `tests/` se generan por código (ruido pseudoaleatorio y degradados), por lo que no tienen procedencia externa.
- Imágenes de muestra en `assets/samples/`: *pendiente; declarar aquí autor, fuente y licencia de cada una.*

## Uso de herramientas de IA

| Herramienta | Uso |
|---|---|
| Claude Code (Anthropic) | Generación de código y documentación de las fases 1 y 2 a partir de la especificación del proyecto (CLAUDE.md), pruebas automatizadas en el navegador y redacción de borradores de `docs/` |

**Aportaciones propias:** *pendiente de completar por el autor.*
