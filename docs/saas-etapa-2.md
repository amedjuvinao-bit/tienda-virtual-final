# SaaS: registro de negocios y aislamiento inicial

Base de trabajo: `main` en `3ead25bb2574a41ed7e27b02d747059af2fbcbf8`.

Esta etapa incorpora el registro de negocios, la pertenencia de usuarios y la
autorización de contexto. La adaptación de los módulos comerciales corresponde
a la etapa 3; el registro público y el aprovisionamiento completo de una tienda,
a la etapa 4. No se habilitan compras de varios negocios con este cambio.

## Componentes y propiedad de datos

| Componente | Ubicación | Responsabilidad |
| --- | --- | --- |
| Núcleo comercial modular | `backend/` | Identidad y sesiones existentes; módulos comerciales actuales; gateway autenticado hacia SaaS. |
| Servicio SaaS independiente | `services/saas/` | Negocios, identificadores reservados y pertenencias. Conexión y base MongoDB propias. |
| Contrato compartido sin acceso a bases | `shared/saas/` | Identidad de servicio y funciones explícitas de aislamiento. |
| Servicio de notificaciones | Etapa 6 | Separación del envío de mensajes; no se extrae en esta etapa. |

La identidad actual `AdminUser` se utiliza como sujeto autenticado global. Su
rol administrativo no concede acceso a los negocios. El servicio SaaS determina
el rol de cada pertenencia y es el único propietario de `saas_tenants` y
`saas_memberships`. El núcleo consulta su API; no abre una conexión a esa base.
Las bases pueden pertenecer al mismo clúster, con usuarios y permisos de base
separados. No se deben compartir las credenciales de acceso a las bases.

Cada negocio recibe un UUID v4 inmutable. La combinación negocio–usuario es
única; un usuario puede pertenecer a distintos negocios con roles diferentes.
La creación del negocio y de su propietario inicial es transaccional. Repetir
el mismo registro con el mismo usuario, nombre e identificador devuelve el
registro existente; un identificador ocupado por otro usuario produce conflicto.
El negocio queda `preparing`: no se crean productos, usuarios de prueba ni
conexiones de pago. La administración de pertenencias se añadirá con sus reglas
de invitación y verificación de identidad en etapas posteriores.

## API y autenticación

El navegador utiliza la sesión administrativa existente para acceder a:

| Método | Ruta del núcleo | Resultado |
| --- | --- | --- |
| POST | `/api/saas/tenants` | Registrar `{ name, slug }` y asignar al usuario autenticado como propietario. |
| GET | `/api/saas/tenants` | Listar únicamente negocios con pertenencia activa del usuario. |
| GET | `/api/saas/tenants/:tenantId/context` | Obtener negocio y pertenencia vigentes. |
| GET | `/api/saas/tenants/:tenantId/memberships` | Listar pertenencias del negocio, solo para su propietario. |

Las listas tienen un límite de 100 registros y devuelven un error explícito si
se necesita paginación; nunca se truncan silenciosamente. Las rutas equivalentes
del servicio empiezan en `/v1/tenants` y exigen una afirmación de servicio firmada.
No existe un bypass para el propietario global ni un superadministrador implícito.

El gateway valida una sesión real de base de datos, incluidos revocación,
usuario activo, versión de token, cambio de contraseña y política 2FA. Emite un
JWT interno HS256 de 30 segundos con emisor, audiencia, sujeto y huella SHA-256
del cuerpo, método y ruta exactos. La clave SaaS es independiente de `JWT_SECRET`
y no se devuelve al navegador. No se transmiten los permisos globales como
permisos del negocio. El servicio no acepta tokens administrativos directamente.

El identificador de ruta es una selección, no una autorización: la pertenencia
se comprueba en el servidor en cada operación. Las cabeceras del navegador no
otorgan acceso. Las respuestas personales usan `Cache-Control: no-store`.
La suspensión del negocio o de una pertenencia se aplica en la siguiente
solicitud, sin caché de autorizaciones. Un fallo del servicio produce 503; no
hay retorno a consultas globales.

## Activación segura y compatibilidad

`SAAS_ENABLED` es `false` por defecto. En este estado la tienda conserva sus
rutas, permisos y tareas actuales; las rutas SaaS devuelven 404.

En una instalación de desarrollo separada, `SAAS_ENABLED=true` exige URL y clave
del servicio. En este modo se permiten las rutas SaaS y un conjunto explícito de
operaciones de identidad. Se bloquean las rutas comerciales, las pantallas
administrativas globales, los archivos y los webhooks que todavía no se han
adaptado. Tampoco arrancan las cinco tareas comerciales globales de `index.js`.
Este bloqueo precede a las rutas de webhooks y de archivos.

No activar este modo en Rosa Boutique durante esta etapa. Aún faltan los
adaptadores comerciales, la migración de datos, la resolución del negocio por
dominio/subdominio y la interfaz de selección/registro. `commercialReady` es
siempre `false` para expresar esa condición en el contrato.

## Consultas e índices preparados para la etapa 3

`tenantContext.cjs` proporciona un contexto inmutable construido en el servidor.
Copiarlo desde JSON no produce un contexto autorizado. Las funciones
`tenantFilter`, `tenantDocument` y `tenantUpdate` añaden el identificador del
negocio y rechazan intentos de sustituirlo. Las actualizaciones no pueden cambiar
`_id` ni reemplazar documentos completos. Se preservan tipos BSON en los filtros.

`tenantPipeline` antepone el filtro de negocio y permite un conjunto limitado de
etapas de lectura. Bloquea `$lookup`, `$unionWith`, `$graphLookup`, `$out`, `$merge`
y JavaScript del servidor. Los cruces entre colecciones necesitarán adaptadores
específicos que validen los dos lados de la relación.

`tenantIndex` prepara claves compuestas por negocio. No modifica automáticamente
los índices existentes ni convierte TTL o `_id`. La etapa 3 deberá revisar cada
consulta, agregado, acceso al driver, referencia, exportación, caché, archivo,
webhook y tarea de fondo. Agregar un campo o un middleware de Mongoose no basta
para habilitar un módulo. Las colecciones geográficas de referencia siguen
siendo globales; las credenciales y la información comercial son del negocio.

El servicio exige índices físicos y MongoDB con transacciones antes de escuchar
HTTP. El comando de índices consulta por defecto y nunca elimina índices:

```sh
npm --prefix services/saas ci
node --env-file=services/saas/.env services/saas/scripts/indexes.js --plan
node --env-file=services/saas/.env services/saas/scripts/indexes.js --apply
node --env-file=services/saas/.env services/saas/scripts/indexes.js --verify
node --env-file=services/saas/.env services/saas/src/server.js
```

Crear `.env` local desde `services/saas/.env.example`, apuntando a una base SaaS
vacía y exclusiva y generando una clave aleatoria de al menos 32 bytes. No
versionar ese archivo. En alojamiento se proporcionan las variables mediante el
entorno y se ejecuta `npm --prefix services/saas start`. El gateway requiere
`SAAS_SERVICE_URL` y la misma `SAAS_SERVICE_SECRET`; HTTPS es obligatorio salvo
HTTP en loopback de desarrollo. No se admiten credenciales dentro de la URL.

`deploy/saas.Dockerfile` permite construir el servicio por separado desde la raíz
del repositorio, como usuario sin privilegios. No se modifica `render.yaml`, no
se aprovisionan recursos y no se activa ningún plan de pago en esta etapa. El
desajuste de `render.yaml` respecto al plan Free actual sigue pendiente antes de
cualquier publicación de infraestructura. Los respaldos de producción deberán
incluir tanto la base de identidad/comercio como la base SaaS.

## Validación reproducible

```sh
npm --prefix services/saas test
npm --prefix backend run test:saas
SAAS_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_test_local?replicaSet=rs0' npm --prefix services/saas run test:integration
```

La integración exige una URI loopback con nombre `saas_test_*`. Genera dos bases
temporales, las elimina al terminar y rechaza Atlas y nombres ajenos a pruebas.
Utiliza sesiones administrativas reales, dos servidores HTTP y un replica set.
Comprueba creación atómica, rollback, registro concurrente, revocación, roles
por negocio, aislamiento de consultas/actualizaciones/agregados, tipos BSON e
índices únicos físicos. Las credenciales de prueba se generan en cada ejecución.

`saas-ci.yml` ejecuta estas pruebas, audita dependencias y construye las imágenes
SaaS y comercial. La ejecución remota requiere publicar la rama en GitHub; no
despliega servicios en Render.

Validación local de esta implementación: 33 pruebas nuevas aprobadas (12 de
contrato/servicio, 7 de gateway y 14 resultados de integración, incluyendo la
prueba principal y sus subpruebas). También se comprobaron la
compilación del frontend, 15 pruebas del asistente, 25 pruebas de compatibilidad
backend, 7 de instalación real y las validaciones de sesiones, autenticación y
ciclos CommonJS. La auditoría del servicio no encontró vulnerabilidades.
Los procesos Node reales se ejecutaron contra un replica set MongoDB 7.0.24
desechable. La construcción de imágenes Docker queda para CI: el ejecutor local
no tiene Docker instalado.
