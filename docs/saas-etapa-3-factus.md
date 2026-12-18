# SaaS: Factus por negocio en Sandbox y Producción

Bloque de Factus de la etapa 3, sobre `main` en `82f57d4a`.
Amplía las tareas durables de pagos manuales con configuración fiscal, emisión,
conciliación y descarga por negocio. Cada propietario conecta su cuenta desde el panel.
La instalación individual conserva su integración.

## Alcance

El propietario o administrador solicita su cuenta y credenciales directamente a Factus,
elige Sandbox o Producción en el panel y configura sus cuatro credenciales y NIT,
verifica la empresa, consulta y elige rangos de factura y nota crédito y activa
sedes propias. Cada perfil conserva las sedes elegidas; el permiso general de
facturación de una sede por sí solo no permite emitir con este adaptador.

Los pagos manuales confirmados producen una factura por pedido en su entorno original.
Producción exige activación expresa y solo admite pagos nuevos de las sedes elegidas.
Un pago de pruebas no se convierte en una emisión real al cambiar el selector. Una
factura aceptada permite solicitar una nota crédito total con motivo y confirmación
explícita; repetir la misma solicitud conserva la intención. Otro motivo produce
conflicto. No devuelve dinero ni repone inventario. PDF/XML solo se descargan tras
comprobar nuevamente el documento y su pertenencia en el proveedor.

La activación de Producción exige `productionConfirmed=true`, verificación de empresa
y rangos y selección de sedes propias. Se registra actor y fecha. Guardar las claves
o verificar la conexión no emite ni activa automáticamente.

No se habilitan notas parciales, pasarelas, reembolsos, correo, logística,
entregas ni eliminación de documentos. Los payloads usan `send_email=false`.

## Persistencia y seguridad

| Modelo | Responsabilidad |
| --- | --- |
| `TenantFactusProfile` | Versiones de configuración y entorno inmutable, claves cifradas, empresa, rangos, sedes y autorización de producción. |
| `TenantFactusOperation` | Entorno y referencia estables, perfil y pedido originales, comprador, payload y totales congelados. |
| `ElectronicInvoice` | Documento y notas crédito del módulo de Facturación existente. |
| `TenantAutomationTask` | Entorno y perfil fiscal del pago, reclamación, intentos, vencimiento y recuperación por negocio. |

Ambos modelos nuevos tienen filtro e índices por negocio. El instalador registra
todos los modelos; el arranque SaaS exige verificar sus índices físicos. No migra
automáticamente datos anteriores. El contexto interno del worker no concede
facultades de administrador; obtiene un permiso nuevo del registro antes de Factus.

Las credenciales utilizan AES-256-GCM y HKDF por negocio. Los datos autenticados
incluyen negocio, versión y campo. No se aceptan textos cifrados del navegador.
Las consultas públicas excluyen claves, tokens y payloads; la auditoría enmascara
las cuatro credenciales antes de registrar tanto éxitos como errores.

Guardar crea una nueva revisión en una transacción, desactiva la anterior y exige
verificar y activar de nuevo. Las operaciones existentes conservan perfil y payload.
Cambiar de entorno exige escribir las cuatro credenciales: no se conservan claves
del entorno anterior. Solo hay un perfil activo por negocio; las revisiones anteriores
permanecen para consultar documentos históricos.

Una nueva contraseña solo se utiliza para operaciones anteriores si la cuenta
verificada coincide en entorno, empresa, NIT, Client ID y usuario. Cambiar de cuenta no
cambia el destino de documentos anteriores. Conservar la clave maestra y el
historial de perfiles es necesario para consultar estos documentos.

## Emisión y recuperación

Se reutilizan los cálculos, conciliación de totales, construcción del comprador y
payloads, normalización de rangos y validación de documentos del módulo existente.
No se utilizan fallbacks globales ni el procesador general de pospago.

Al preparar la operación se comprueban el pedido manual pagado, evidencia propia,
monto exacto en COP, sede seleccionada y habilitada, cliente y productos del negocio
y reserva confirmada según la política canónica. La referencia combina UUID del
negocio, entorno, tipo e ID del pedido. La operación y el documento local se reservan en una
transacción antes de enviar; HTTP nunca se realiza dentro de ella.

Las únicas URLs base son `https://api-sandbox.factus.com.co` y
`https://api.factus.com.co`, elegidas en el servidor a partir del entorno persistido.
No hay respaldo automático hacia el otro entorno. Se prohíben redirecciones,
se acota tiempo y tamaño de respuestas y se respeta el vencimiento del permiso
interno. No se reciben URLs desde el navegador ni `FACTUS_*` globales como respaldo.

Primero se busca la referencia exacta y se obtiene el documento completo si existe.
Antes del primer envío se comprueba el rango vigente y se marca durablemente la
intención. La vigencia usa `America/Bogota`; no se admiten rangos externos,
eliminados, inactivos, agotados, futuros o de otro documento.

El pago guarda su entorno y perfil fiscal dentro de la transacción del outbox.
El worker solo reclama tareas del entorno activo. Una rotación de contraseña de la
misma cuenta conserva el perfil y autorización original del pago, incluso antes de
preparar el documento. Si cambia la cuenta, la tarea requiere revisión.
Una pausa o cambio de perfil se comprueba de nuevo antes del primer POST.

La recuperación de tareas históricas sin prueba de su entorno utiliza `unassigned`:
no se envían automáticamente a ninguno de los dos proveedores. Las tareas anteriores
sin campo de entorno conservan la compatibilidad Sandbox, nunca Producción.

La respuesta debe coincidir en referencia, empresa, comprador, total, numeración y,
para notas, factura original. Aceptar exige marca de validación e identificador
fiscal válido. Documento, pedido y tarea se confirman juntos y con reclamación
vigente; una respuesta tardía de un trabajador anterior no confirma resultados.

**Respuesta ambigua:** una vez registrada la intención no se repite automáticamente
el POST. Si Factus recibió el documento, los siguientes intentos lo recuperan por
referencia. Si no aparece, requiere revisión con el proveedor. Esto incluye una
caída entre marcar la intención y enviar: no se inventa otro payload ni referencia.
Cinco intentos dejan la tarea detenida. El reintento manual auditado solo reanuda la
consulta; no borra la intención ni permite repetir una emisión incierta.

Un documento remoto sin validar permanece enviado y se vuelve a consultar; no se
muestra como aceptado ni permite descargar un supuesto documento oficial.

## Pantalla y API

Facturación ofrece selector Sandbox/Producción, conexión de cuenta, verificación
y activación por sedes, además de
estado de tareas, reintento, nota total y PDF/XML. Las rutas fiscales globales siguen
cerradas en SaaS. Cambiar de negocio o identidad desmonta el formulario, elimina
borradores de claves y confirmaciones, cancela peticiones y descarta respuestas tardías.
Guardar otro entorno recarga toda la pantalla, incluido el resumen.

Resúmenes, listas, notas y reportes filtran `ElectronicInvoice` por el entorno
guardado: Producción solo incluye `dianResponse.environment=1`; Sandbox excluye ese
valor. El filtro conserva el aislamiento por negocio en consultas y agregaciones,
incluso con operaciones concurrentes. La lista de tareas identifica el entorno de
cada documento. Las descargas históricas y notas utilizan el perfil y entorno
originales; una nota real exige confirmar `environment=production` además del motivo.
La nota no devuelve dinero ni modifica inventario.

Todas las rutas usan `/api/saas/tenants/:tenantId/finance/factus` y requieren sesión,
pertenencia vigente y `billing:view`:

| Ruta | Permiso adicional | Acción |
| --- | --- | --- |
| `GET /profile`, `GET /branches` | `billing:settings` | Consultar datos seguros y sedes propias. |
| `PUT /profile` | `billing:settings` | Nueva revisión cifrada con revisión esperada. |
| `POST /verify`, `POST /activation` | `billing:settings` | Verificar o activar el perfil propio; Producción exige confirmación real. |
| `GET /jobs` | — | Consultar hasta 50 tareas con cursor. |
| `POST /orders/:id/invoice` | `billing:create` | Conservar o registrar la tarea del pedido pagado. |
| `POST /invoices/:id/credit-note` | `billing:credit_note` | Solicitar nota total con motivo y confirmación. |
| `POST /jobs/:id/retry` | `billing:retry` | Reanudar tarea propia detenida. |
| `GET /operations/:id/pdf`, `GET /operations/:id/xml` | `billing:download` | Comprobar y descargar documento propio validado. |

Los permisos se conceden al propietario/administrador del negocio con la capacidad
habilitada; un miembro o propietario global ajeno no los adquiere. Las descargas
validan los bytes y usan adjuntos con `no-store` y `nosniff`.

## Activación y pruebas

`SAAS_FACTUS_ENABLED=false` es el valor predeterminado y permanece apagado en
`render.yaml`; exige los siete bloques anteriores. Se necesita una
`BILLING_ENCRYPTION_KEY` estable, independiente de sesión, servicio SaaS y Pagos.
El repositorio no incluye secretos. Activar el servidor no sustituye verificar y
activar el perfil propio. Guardar credenciales o verificar no emite documentos.

Antes de habilitarlo en revisión, aplicar y verificar índices con la herramienta
existente de Catálogo. Cada propietario conecta primero su cuenta elegida, verifica
empresa y rangos y selecciona sus sedes. En Producción debe autorizar expresamente
documentos reales. No copiar credenciales globales ni ejecutar emisiones de prueba
contra el host de producción. No se trasladan pedidos probados en Sandbox a Producción.

La suite usa MongoDB desechable con transacciones y HTTP controlado. Cubre dos
negocios, permisos, cifrado cruzado, rangos y sedes, concurrencia, respuesta perdida,
conciliación, notas totales, descarga ajena, rotación concurrente y auditoría. La
pantalla prueba identidad, aislamiento, StrictMode, confirmación real, cambio de
entorno y recarga completa de los datos fiscales. La CI
comprueba también los módulos anteriores, instalador y carga en Docker.

**No se ha llamado a una cuenta real de Factus en estas pruebas.** Los dos hosts se
interceptan con respuestas controladas. La conexión real se verifica al configurar
la cuenta de cada propietario desde su panel. No se pide una cuenta central para
los negocios. La validación operativa con el proveedor permanece pendiente; los
ensayos locales no utilizan bases, pagos ni documentos reales de producción.

Referencias oficiales del contrato:

- https://developers.factus.com.co/autenticacion/auth/

- https://developers.factus.com.co/facturas/tipos-de-documento/estandar/
- https://developers.factus.com.co/rangos-de-numeracion/facturacion/obtener-rangos/
- https://developers.factus.com.co/empresas/ver/
- https://developers.factus.com.co/notas-credito/crear-y-validar/

El siguiente bloque financiero es adaptar pasarelas y reembolsos por negocio. La
prueba conjunta de proveedores y correo precede la operación comercial SaaS real.
