# SaaS: Productos e inventario por negocio

Primer bloque de la etapa 3, sobre la etapa 2 (`edbab4a`). El núcleo comercial
conserva sus módulos y reglas; el servicio SaaS sigue siendo dueño de negocios
y pertenencias. El catálogo y el inventario usan colecciones compartidas con
`tenantId` y contexto autorizado en el servidor.

## Alcance

| Área | Comportamiento |
| --- | --- |
| Productos | Creación, edición, variantes, categorías, colecciones, operaciones masivas y archivo dentro del negocio autorizado. |
| Inventario | Existencias, ajustes, traslados, aprobaciones, reversos, Kardex, alertas y exportación con el mismo contexto. |
| Sedes | Preparación de una sede principal propia; lectura y creación de sedes secundarias para inventario. |
| Permisos | Propietario y administrador operan el catálogo; miembro consulta. El rol de la identidad global no amplía la pertenencia. |
| Imágenes | Subida autenticada por el servidor a una carpeta Cloudinary por negocio. |
| Auditoría | Catálogo en `tenant_catalog_audit_logs`; identidad y 2FA conservan su colección global existente. |

Pedidos, clientes, checkout, pagos, facturación, webhooks y trabajos comerciales
de fondo permanecen pendientes de adaptación. `commercialReady` sigue siendo
`false`. Las lecturas relacionadas de reservas y pedidos en inventario también
exigen contexto propio. Los movimientos manuales no aceptan referencias a
pedidos o documentos externos hasta que sus módulos estén adaptados.

## API

Las rutas parten de `/api/saas/tenants/:tenantId/catalog`. El gateway valida
una sesión real y consulta al servicio SaaS la pertenencia vigente. Ni el cuerpo
ni las cabeceras del navegador pueden sustituir ese contexto. Ante acceso
denegado o fallo del servicio no se vuelve a las rutas globales.

| Ruta relativa | Uso |
| --- | --- |
| GET `/context` | Perfil y estado de preparación, sin escrituras. |
| POST `/initialize` | Preparación explícita por el propietario; sede, configuración limpia y estado en una transacción idempotente. |
| `/products`, `/inventory`, `/variants` | Adaptadores de los routers existentes, con sus validaciones y transacciones. |
| GET/POST `/branches` | Consultar sedes propias y crear una secundaria. |
| POST `/uploads` | Cargar imágenes en la carpeta del negocio. |
| GET `/geo/...` | Referencias geográficas compartidas de solo lectura. |

Las rutas globales como `/api/products` y `/api/admin/inventory` permanecen
bloqueadas en modo SaaS. Preparar este catálogo no activa compras o facturación.

## Persistencia e índices

`AsyncLocalStorage` conserva el contexto en cada solicitud y en su auditoría
posterior a la respuesta. Consultas, guardado de documentos, actualizaciones,
operaciones masivas y agregados exigen contexto. El guardado de un documento
existente incluye el negocio en su filtro de persistencia. El único `$lookup`
permitido une existencias con filtro propio en ambos lados. Las demás uniones
entre colecciones necesitan un adaptador específico.

Los contadores se identifican por negocio y clave. Los índices comerciales
incluyen `tenantId`: códigos de producto, slug, sedes y numeraciones pueden
repetirse entre negocios. Los índices dispersos conservan la exclusión de campos
ausentes mediante filtros parciales. Los TTL mantienen su forma original y
`_id` sigue siendo globalmente único. Configuración y estado inicial son únicos
por negocio.

El backend verifica datos e índices antes de escuchar HTTP. No crea índices
automáticamente. Con ambas variables activadas y una base de desarrollo
explícita:

```sh
node --env-file=backend/.env backend/scripts/manageTenantCatalogIndexes.js --plan
node --env-file=backend/.env backend/scripts/manageTenantCatalogIndexes.js --apply
node --env-file=backend/.env backend/scripts/manageTenantCatalogIndexes.js --verify
```

`--plan` es el valor predeterminado. `--apply` solo crea índices cuando no hay
documentos sin asignar ni índices únicos globales incompatibles. Nunca borra
datos ni índices. Convertir los datos existentes de Rosa Boutique requiere una
migración independiente y revisada; este bloque no la ejecuta.

La protección cubre los métodos de Mongoose revisados, no el acceso arbitrario
al driver `Model.collection` o `connection.db`. El plan usa el driver de forma
deliberada para inspección administrativa. Los futuros módulos deben revisar
también referencias, agregados, cachés, archivos y trabajos de fondo.

## Panel

`ProductosAdmin`, `FormularioProducto` e `InventoryAdmin` aceptan un `tenantId`
explícito. El proveedor valida el perfil antes de mostrar la pantalla. Cambiar
de negocio desmonta sus componentes, limpia borradores y cancela solicitudes,
incluidas respuestas tardías. Un identificador inválido muestra error; omitir
la propiedad conserva el comportamiento de la tienda individual.

La selección de negocio y sus rutas completas se integrarán en la etapa 4.
Entonces todas las pantallas relacionadas deben recibir el mismo contexto;
envolver solo el listado no conecta el flujo completo. Este bloque conserva el
menú y no habilita el registro público de negocios.

## Activación y validación

`SAAS_ENABLED=false` y `SAAS_CATALOG_ENABLED=false` siguen siendo los valores
predeterminados. Activar el catálogo requiere ambas variables, servicio SaaS
configurado, MongoDB con transacciones e índices revisados. No activar estas
variables sobre una instalación individual pendiente de migración.

```sh
npm --prefix backend run test:saas-catalog
SAAS_CATALOG_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_catalog_test_local?replicaSet=rs0' npm --prefix backend run test:saas-catalog-integration
npm --prefix frontend run test:tenant-catalog
npm --prefix frontend run build
```

La integración rechaza bases remotas y nombres ajenos a `saas_catalog_test_*`.
Crea y elimina sus propias bases temporales. Comprueba dos negocios con sesiones
y HTTP reales: códigos repetidos, referencias ajenas, concurrencia, aprobaciones,
traslados, cantidades válidas, renombrado de categorías, rollback, índices físicos
y arranque real con los demás módulos bloqueados.

Validación local: 30 resultados nuevos aprobados (4 de contexto/configuración,
15 de integración incluyendo la prueba principal y sus subpruebas, y 11 del
panel y su cliente), además de compilación del frontend. Se verifican también
las pruebas existentes de formularios y permisos, validación de productos,
taxonomía, las cuatro etapas y cierre de Inventario, instalación individual,
sesiones y ausencia de ciclos CommonJS.

Se actualizó una expectativa antigua de variantes: rechazar un color visible
no implica necesariamente que la clave normalizada sea incoherente. Se añadió
una prueba explícita de clave que contradice sus atributos. La validación
comercial permanece igual.

`saas-ci.yml` incluye pruebas, compilación y carga del adaptador en la imagen
comercial. Docker se verifica en GitHub; no está instalado en el ejecutor local.
La integración no crea servicios ni cambia planes de Render. `render.yaml`
conserva el alojamiento Free actual, sin disco persistente y con las tres
variables SaaS desactivadas. La selección de negocio sigue pendiente.
