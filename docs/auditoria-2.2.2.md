# Revisión de Spotifree 2.2.2

El informe de 2.2.1 contó 33 fallos. Había 30 entradas individuales, incluido un proceso de pruebas, y tres grupos que también fallaron por una subprueba. Los grupos eran v054, v059 y v062. Los identificadores indican el archivo de tests y la línea en la versión fa53856.

| Nº | Prueba | Diagnóstico y actuación |
|---|---|---|
| 1 | era 49 | La cabecera fija cambia de fondo al desplazarse. La prueba exigía desenfoque. |
| 2 | v050 8 | El patrón de versión rechazaba la serie 2.x. Ahora se comprueba la versión mínima. |
| 3 | v050 13 | Se compara APP_VERSION con package.json conservando la comprobación del historial de 0.5. |
| 4 | v052 99 | La prueba exigía silenciar el audio si los metadatos diferían. Se comprueba que la verificación deje sonar el audio. |
| 5 | v053 26 | El karaoke activa la mezcla continua y conserva el cambio de fuente al restaurar la original. |
| 6 | v053 33 | La prueba esperaba un espaciado superior antiguo de la biblioteca móvil. |
| 7 | v054 7 | Tarjeta móvil de DJ de 118 px y botón de 32 px. La prueba exigía otras medidas. |
| 8 | v055 89 | Las pestañas siguen montadas. Había cambiado el relleno de búsqueda y biblioteca. |
| 9 | v056 66 | Al alternar aleatorio se recupera el contexto si la cola original quedó reducida a una pista. El móvil pasa las pistas reproducibles en orden. |
| 10 | v059 56 | SoundCloud declaró 45 pistas y se importaron 45. Se compara con el total publicado en cada ejecución en vez de exigir 70. |
| 11 | v061 69 | La música empieza antes del saludo. El servicio de voz baja el volumen cuando habla. |
| 12 | v061 96 | El temporizador se cancelaba al recibir las cabeceras. Ahora cubre también la lectura del audio o JSON. |
| 13 | v062 44 | El DJ precarga el saludo elegido en lugar de solicitar seis frases de antemano. |
| 14 | v063 10 | La pista se valida antes de completar la portada. La prueba dependía del nombre de una variable. |
| 15 | v063 40 | Segundo control de tiempo de voz. Se valida la cancelación con AbortController y la recuperación del volumen. |
| 16 | v063 50 | El límite actual es 2,5 s cuando faltan canciones locales. Antes se dejaba la consulta pendiente al vencer el plazo. Ahora se envía la cancelación y se libera el temporizador. |
| 17 | v067 42 | La tarjeta de escritorio mide 116 o 124 px. Se actualizó la comprobación visual. |
| 18 | v069 14 | El fundido es relativo al volumen elegido. Imponer un mínimo absoluto podría subir el volumen de quien escucha bajo. |
| 19 | v069 37 | El servicio de voz reduce el volumen al 32 % en 750 ms y el DJ lo restaura. La prueba exigía duplicar la orden. |
| 20 | v071 21 | Se verifica que se puede seleccionar la opción Sorpréndeme. La prueba dependía del color anterior. |
| 21 | v072 6 | El título del navegador usa el estado real de reproducción, incluida la pausa. |
| 22 | v073 proceso | Falló al forzar el cierre de Node en Windows. Las cuatro comprobaciones de Discord pasaron sin forzar la salida. |
| 23 | v074 73 | El karaoke suaviza la ganancia del canal central con una constante de 0,02 s. Se comprobaba el filtro anterior. |
| 24 | v082 125 | Lista cerrada de versiones hasta 1.7.1. Se comprueba la coherencia de versión y el historial de 1.1. |
| 25 | v082 296 | La aserción dependía de espacios y saltos de línea. La revisión adicional detectó riesgos al cambiar de usuario. Se separan las cachés, se valida la sesión vinculada y se descartan respuestas tardías. |
| 26 | v082 412 | Tener una lista pendiente de subir se confundía con tener datos más recientes. Se separan ambos estados, se respetan los borrados y se da prioridad a las estadísticas de la copia más reciente. |
| 27 | v083 194 | El perfil de artista móvil conserva el contexto de la lista y filtra pistas no reproducibles. Se comprobaba una llamada antigua. |
| 28 | v083 223 | Se comprueba la versión mínima, el historial 1.2 y la coincidencia entre manifiesto y registro de cambios. |
| 29 | v201 63 | Los enlaces compartidos apuntan a www.spotifree.es. La prueba esperaba el dominio anterior de Vercel. |
| 30 | v207 75 | Los finales de línea de Windows impedían reconocer la misma regla de color blanco en las letras. Se normalizan en la prueba. |
| 31 | v054 grupo | Repite el fallo 7. |
| 32 | v059 grupo | Repite el fallo 10. |
| 33 | v062 grupo | Repite el fallo 13. |

## Seguridad y alcance

- [Aviso de plist](https://github.com/advisories/GHSA-rwwr-mcmf-whxp). Capacitor instalaba plist 3.1.1. Se fija la versión corregida 5.0.1 para las tres rutas de dependencia.
- [Aviso de Vite](https://github.com/advisories/GHSA-p4f5-76q4-ffq7). Se actualiza el servidor de desarrollo de 8.3.5 a 8.3.7. La exposición depende de que el servidor de desarrollo sea accesible por red.

La revisión combina pruebas de comportamiento, comprobaciones estáticas del código y consultas externas. Las comprobaciones de estilos no verifican el aspecto en cada pantalla. No se ha probado en un coche físico. Las pruebas nuevas de recuperación simulan respuestas de red y almacenamiento local.
