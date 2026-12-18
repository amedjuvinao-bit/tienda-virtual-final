# SaaS: procesos automáticos por negocio

Tercer bloque financiero de la etapa 3, sobre `main` en `2031a038`.
Extiende la confirmación manual con un outbox transaccional y un worker dentro
del backend existente. No necesita Redis, otro microservicio ni recursos nuevos.

El bloqueo fiscal descrito aquí se conserva con `SAAS_FACTUS_ENABLED=false`.
El bloque posterior de [Factus por negocio](saas-etapa-3-factus.md) permite
procesar facturas y notas crédito en el entorno que habilite expresamente cada negocio.

## Operación implementada

Cuando `SAAS_AUTOMATION_ENABLED=true`, cada pago manual guarda dos tareas durables
en `tenant_automation_tasks`: factura y cumplimiento. Se escriben dentro de la
misma transacción que la evidencia, existencias, pedido, cliente y eventos.
Una caída no deja un pago confirmado sin sus tareas nuevas. La clave única
`tenantId + key` identifica cada etapa por su evidencia y evita duplicarla.

**Las tareas fiscales y de cumplimiento quedan bloqueadas**, con el código
`TENANT_POST_PAYMENT_NOT_READY`, hasta adaptar sus proveedores por negocio.
No se ejecutan Factus, pasarelas, correo, logística ni entregas digitales.
`postCommit.status=deferred`, `scheduled=false`, `postPaymentAutomation=false`
y `commercialReady=false` conservan su significado. El outbox guarda intención;
no acredita la ejecución de una factura o entrega.

El trabajo automático que sí se ejecuta es el mantenimiento local del negocio:

1. Liberar reservas vencidas mediante el servicio canónico, cerrar los pedidos
   manuales pendientes sin pago y registrar sus eventos.
2. Recuperar las tareas de pagos anteriores que no las tenían. Solo admite
   evidencia propia vinculada al pedido manual pagado y a su confirmación.
   No vuelve a confirmar pagos, descontar existencias ni actualizar clientes.

La segunda operación avanza mediante un cursor durable por lotes de 50 evidencias;
al terminar empieza un nuevo recorrido en una ejecución posterior. Omite vínculos
huérfanos o ajenos. Los pagos nuevos no esperan este recorrido: crean su outbox
en su propia transacción.

## Recuperación y concurrencia

Cada negocio tiene una tarea recurrente de mantenimiento. Su reclamación es
atómica y tiene un token exclusivo y un vencimiento de 30 segundos. El worker
comprueba ese token al comenzar y al reconocer el trabajo dentro de la misma
transacción que sus efectos locales. Otro proceso que recupere una tarea
abandonada cambia el token: el proceso anterior ya no puede confirmar efectos.
Los conflictos de escritura se revierten y se concilian por la transacción.

Los fallos revierten el lote completo y programan espera de 5, 10, 20 o 40 segundos,
con una variación aleatoria inferior a un segundo. Tras cinco intentos fallidos
la tarea queda detenida (`dead`). Un propietario o administrador con
`orders:status` puede reanudarla; quedan el contador, la identidad y la auditoría
del reintento. Una tarea bloqueada de factura o cumplimiento no admite ese botón.

Cada ciclo consulta hasta 50 negocios, con paginación, cada 15 segundos. Cada
mantenimiento exitoso queda programado para al menos un minuto después y procesa
hasta 25 reservas. No hay garantía de puntualidad: el servidor debe estar en
ejecución y la base y el registro deben estar disponibles. Al reiniciar recupera
el trabajo durable cuando venza su reclamación anterior. Un lote con existencias
inconsistentes requiere revisar y corregir esos registros antes de reanudarlo;
no omite silenciosamente la reserva dañada.

Estos efectos son transacciones locales. La futura conexión a un proveedor externo
necesitará además su propia idempotencia y conciliación ante respuestas ambiguas;
no debe introducirse una llamada HTTP dentro de esta transacción.

## Autoridad y aislamiento

El worker descubre negocios mediante rutas internas firmadas del registro:

- `GET /v1/automation/tenants`, con cursor UUID opcional `after`.
- `GET /v1/automation/tenants/:tenantId/permit`.

Su audiencia y sujeto JWT son distintos de las solicitudes de usuario. La firma
está ligada al método, ruta, contenido y vencimiento. Una credencial de usuario
no abre estas rutas y una de automatización no permite registrar negocios o
consultar pertenencias. Se reutiliza la clave interna de comunicación; no se
entrega al navegador.

Solo se descubren negocios `preparing` o `active`; el mantenimiento requiere
además un catálogo inicializado. Antes de cada ejecución se solicita un permiso
nuevo de 30 segundos que vuelve a consultar el estado del negocio. Una suspensión
impide nuevos permisos; una ejecución ya autorizada puede continuar hasta que
venza su permiso. La persistencia comprueba el permiso en cada operación.

El contexto interno usa una marca en memoria diferente de una pertenencia.
No posee usuario ni rol y no pasa la autorización administrativa. La persistencia
acepta ese contexto exclusivamente para conservar el filtro del negocio; las
rutas de usuario siguen exigiendo sesión y pertenencia vigente. No se usa una
cuenta propietaria ficticia ni se descubren negocios recorriendo colecciones
comerciales sin filtro.

Los errores guardados tienen códigos permitidos. No se conservan contraseñas,
respuestas de proveedores o mensajes internos en la tarea ni en su consulta.
La pausa de mantenimiento y el apagado ordenado incluyen el nuevo worker.
Los trabajadores globales de facturación, envíos y pospago siguen apagados en SaaS.

## Administración

Pedidos muestra el estado del mantenimiento, última ejecución, próximo reintento
y cantidades de facturas/entregas pendientes de habilitación. La consulta y el
botón usan exclusivamente el API del negocio. Cambiar de negocio o identidad
cancela las solicitudes del navegador y descarta respuestas tardías.

- `GET /api/saas/tenants/:tenantId/orders/automation`: permiso `orders:view`;
  devuelve el mantenimiento y totales agrupados, sin información de compradores
  ni tokens de reclamación.
- `POST /api/saas/tenants/:tenantId/orders/automation/:id/retry`: permiso
  `orders:status`, cuerpo vacío; solo reanuda el mantenimiento detenido propio.
  No ejecuta la tarea en la respuesta HTTP.

## Activación

`SAAS_AUTOMATION_ENABLED=false` es el valor predeterminado de `.env.example`
y `render.yaml`. Exige los seis indicadores SaaS anteriores habilitados. Con
la opción apagada se conservan el flujo individual y el bloque manual anterior.
La instalación actual conserva todas las opciones SaaS desactivadas.

Antes de habilitarlo en una instalación SaaS separada:

1. Publicar el registro actualizado. Revisar, aplicar y verificar sus índices
   con `npm --prefix services/saas run indexes:plan`, `indexes:apply` e
   `indexes:verify`, utilizando la base exclusiva del registro. Incluye el nuevo
   índice `saas_tenants_automation_v1`.
2. Preparar las variables SaaS completas en el entorno de revisión y ejecutar
   `node backend/scripts/manageTenantCatalogIndexes.js --plan`, `--apply` y
   `--verify`. El modelo nuevo necesita sus índices físicos por negocio.
   El arranque no migra documentos ni elimina índices incompatibles.
3. Comprobar el proceso en datos Sandbox, su pausa, recuperación y pantalla.
   La emisión fiscal y los proveedores permanecen deshabilitados.

La CI verifica las opciones apagadas del Blueprint, los contratos internos,
las pruebas de MongoDB y la carga del nuevo código en ambos contenedores.
No se cambia el plan, no se crean servicios y no se activa el modo SaaS en Render
como parte de este bloque.

## Validación local

- Registro: 15 pruebas de contexto, firma, rutas y permisos internos.
- Gateway y defensas de todos los bloques: 30 pruebas.
- MongoDB real desechable con transacciones: 14 pruebas del registro, 15 de
  Catálogo, 16 de Clientes, 18 de Pedidos, 14 de Finanzas, 19 de pago manual con
  automatización apagada y 30 con ella activa. Incluyen recuperación, rollback,
  token perdido, concurrencia, límite de intentos, reanudación auditada,
  suspensión y paginación.
- Pantallas SaaS: 56 pruebas, incluidas 6 del estado y reintento, cambios de
  negocio/identidad, respuestas demoradas y StrictMode.
- Compilación del frontend, contrato individual de pago manual (18 controles),
  vencimiento individual, seguridad de sesiones y grafo CommonJS acíclico.

Los contenedores se comprueban en GitHub después de publicar la rama; no se
declara su construcción local. Ninguna prueba utiliza la base de producción o
contacta proveedores de pagos, facturación, envíos o correo.

El siguiente bloque es Factus por negocio: credenciales y rangos propios,
emisión idempotente, conciliación y documentos oficiales en Sandbox.
