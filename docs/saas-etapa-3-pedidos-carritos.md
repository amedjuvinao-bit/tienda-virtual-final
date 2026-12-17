# SaaS: gestión administrativa de Pedidos y Carritos

Tercer bloque de la etapa 3, sobre `main` en `bd8a3d1c`. Reutiliza los
controladores, validadores y transacciones comerciales existentes. Cada operación
requiere una sesión real y pertenencia vigente al negocio seleccionado.

## Alcance

| Área | Comportamiento |
| --- | --- |
| Pedidos | Listado, búsqueda, métricas, cursor, CSV, detalle e indicadores operativos del negocio. |
| Pedidos manuales | Cotización con precios de base de datos, cliente propio y reserva transaccional en una sede habilitada del mismo negocio. |
| Reintentos | Clave de idempotencia por negocio, operador y solicitud; una repetición devuelve el pedido original. La concurrencia responde con conflicto y no duplica pedidos ni reservas. |
| Gestión | Notas, historial, etiquetas, impresión, archivo, exportación y etiquetas masivas conservan el negocio y validan toda la selección. |
| Cliente | Corrección de datos y sincronización de la ficha dentro de la misma transacción y negocio. |
| Estado | Pendiente, procesando, fallido y cancelado para pedidos manuales sin liquidación; la cancelación libera su reserva. |
| Carritos | Resumen, filtros, CSV, detalle, productos canónicos, control de versión, notas, etiquetas, seguimiento interno, vaciado y eliminación por negocio. |
| Reservas vencidas | Acción explícita «Liberar reservas vencidas», transaccional, idempotente y auditada dentro del negocio. |
| Facturas relacionadas | Consulta del resumen propio, incluido el filtro fiscal; la unión comprueba el negocio en ambos lados. |

El propietario y administrador reciben los permisos de este bloque. El miembro
conserva sus permisos previos y no obtiene acceso a pedidos o carritos por tener
un rol global de propietario. Los cobros, confirmación de pago manual,
reembolsos, devoluciones, saldo a favor, logística externa, comunicaciones,
documentos fiscales y checkout público siguen pendientes de adaptación.
`commercialReady` permanece en `false`.

La ficha de Clientes 360 puede mostrar pedidos y carritos propios. Mantiene
cerradas posventa, envíos y saldo a favor en contexto SaaS, aunque el operador
pueda ver pedidos. No consulta las colecciones globales de esas áreas.

## API

Raíz: `/api/saas/tenants/:tenantId/orders`.

| Ruta relativa | Uso |
| --- | --- |
| GET `/context` | Negocio, preparación, permisos explícitos y sedes. |
| POST `/initialize` | Preparación inicial existente por el propietario. |
| GET `/branches` y `/geo/...` | Sedes propias y referencias geográficas compartidas. |
| `/records/admin` | Listado de pedidos con filtros, métricas y exportación. |
| `/records/admin/manual`, `/quote`, `/products`, `/branches` | Creación manual pendiente de pago y sus referencias. |
| `/records/:id` y sus rutas administrativas admitidas | Detalle, notas, historial, datos del comprador y metadatos. |
| `/carts` y sus rutas administrativas admitidas | Carritos propios con concurrencia optimista. |
| POST `/reservations/expire` | Procesar un lote de reservas vencidas del negocio, sin filtros del navegador. |

El adaptador utiliza una lista explícita de operaciones. Las demás rutas
responden `ORDER_OPERATION_NOT_READY` antes de ejecutar los controladores.
El cuerpo no puede cambiar `tenantId`. El precio, sede y referencias se resuelven
en el servidor. Una selección masiva con identificadores ajenos se rechaza antes
de mutar o exportar.

El cambio de estado vuelve a validar el pedido dentro de la transacción.
No convierte estados en evidencia de pago ni ejecuta cumplimiento posterior al
pago. Los pedidos que ya usan recursos de liquidación requieren el bloque
correspondiente. Las reglas de estado de la tienda individual se conservan.

La consulta administrativa de un carrito no lee la configuración global de
correo. Generar enlaces públicos y enviar recuperaciones permanecen cerrados.
El carrito público y su conversión desde checkout se conectarán cuando exista
resolución autorizada del negocio en la tienda pública.

## Persistencia y referencias

Se añaden a las dependencias acotadas `OrderEvent`, `OrderNote`, `IdempotencyKey`,
`ElectronicInvoice`, `OrderReturnPolicy`, `Coupon` y `CouponRedemption`. Las dos
últimas son dependencias del vencimiento de reservas; este bloque no abre sus
pantallas administrativas. `Order`, `Cart`, `Customer`, `Counter`, productos,
sedes e inventario reutilizan el aislamiento de los bloques anteriores.

Los índices únicos incorporan el negocio. El TTL de idempotencia conserva su
forma y plazo originales. La numeración puede repetirse entre negocios. Un
registro fiscal con referencia a un pedido de otro negocio no participa en la
unión ni en el detalle. Las uniones de agregación se autorizan por modelo y
siempre anteponen el filtro de negocio al lado relacionado.

La revisión de índices incorpora todas estas dependencias cuando Pedidos está
habilitado. Los datos sin negocio y los índices únicos globales incompatibles
requieren migración revisada; no se borran, reasignan o convierten al arrancar.

Los trabajos comerciales globales siguen desactivados en SaaS. El botón de
vencimiento permite la operación administrativa explícita; la planificación
continua por negocio y la ejecución de efectos externos siguen pendientes antes
de abrir una plataforma comercial multinegocio.

## Panel

`OrdersAdmin` y `CarritosAdmin` aceptan `tenantId` mediante
`TenantOrdersProvider`. Omitirlo conserva la tienda individual. El contexto se
valida antes de montar la pantalla. Al cambiar de negocio o de identidad se desmontan modales y
borradores, se cancelan las solicitudes y se vuelve a validar la pertenencia. La deduplicación de consultas en vuelo
incluye la instancia de API: dos negocios con filtros idénticos no comparten una
respuesta. No existe un negocio activo mutable dentro del cliente global.

El listado, creación manual, detalle, notas, historial y edición del comprador
usan ese transporte. El panel SaaS limita las acciones y pestañas a las áreas
admitidas. La navegación general y selección de negocio siguen siendo parte de
la etapa 4; añadir estas propiedades no habilita todavía el registro público.

## Activación y validación

`SAAS_ORDERS_ENABLED=false` es el valor predeterminado y queda explícito en el
Blueprint Free existente. Su activación requiere `SAAS_ENABLED=true`,
`SAAS_CATALOG_ENABLED=true`, `SAAS_CUSTOMERS_ENABLED=true`, servicio SaaS y una
base de desarrollo con transacciones e índices revisados. No activar sobre la
instalación individual pendiente de migración. No se crean servicios de Render.

```sh
npm --prefix backend run test:saas-orders
SAAS_ORDERS_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_orders_test_local?replicaSet=rs0' npm --prefix backend run test:saas-orders-integration
npm --prefix frontend run test:tenant-catalog
npm --prefix frontend run build
```

La integración rechaza bases remotas y nombres distintos de `saas_orders_test_*`.
Crea y elimina sus bases temporales. Comprueba HTTP, sesiones y MongoDB reales:
referencias ajenas, creación, repetición concurrente, rollback de cliente/pedido/
contador/reserva, filtros y unión fiscal, notas, selección masiva, sincronización
de cliente, cancelación, vencimiento, carritos con la misma sesión, versiones,
permisos, revocación, revisión de índices y arranque del backend completo.

El workflow SaaS ejecuta estas comprobaciones y verifica la carga del adaptador
en la imagen comercial. Ejecutar las pruebas locales no publica la rama ni
modifica la tienda desplegada.

Validación local del bloque: 32 resultados nuevos aprobados (18 de integración
con MongoDB, incluyendo la prueba principal y sus subpruebas, 3 de configuración
y permisos, y 11 del transporte y pantallas). El conjunto del panel suma 95
pruebas aprobadas. También se comprobaron las cuatro etapas de Órdenes, creación
manual, vencimiento, seguridad, arquitectura, paridad del modelo, máquina de
estados, carritos, sesiones y las cuatro etapas de Clientes. Las integraciones
anteriores de Catálogo y Clientes conservan 15 y 16 resultados aprobados.
Compilación, esquema de Render Free, carga del adaptador en modo producción y
revisión de diferencias completados. Las imágenes Docker y la ejecución remota
se verificarán al publicar la rama y abrir la propuesta de integración.
