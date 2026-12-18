# SaaS: borradores de Pagos y consultas de Facturación

Primer bloque financiero de la etapa 3, sobre `main` en `da3b9f0d`.
Conecta el negocio autorizado con la configuración protegida de Pagos y las
consultas contables existentes. Reutiliza `SiteSettings`, `PaymentAttempt`,
`ElectronicInvoice`, `Order` y los servicios de reportes; no añade un motor
financiero paralelo ni un microservicio por módulo.

## Alcance de este bloque

| Área | Disponible por negocio |
| --- | --- |
| Pagos | Consultar y guardar un borrador Sandbox con revisión optimista. Conservar secretos al dejar campos vacíos. |
| Credenciales | Cifrado AES-256-GCM; clave derivada por negocio y autenticación del nombre del campo. Valores secretos ausentes de respuestas y auditorías. |
| Historial de pagos | Intentos paginados y filtrados por estado o pedido; importes en centavos, moneda, estado y necesidad de conciliación. |
| Facturación | Resumen, documentos registrados, notas crédito, pedidos pendientes de facturar y configuración fiscal redactada en consulta. |
| Reportes | Métricas por período, desgloses y CSV con cursor, lotes y protección de fórmulas. |
| Clientes 360 | Pagos y facturas relacionados con pedidos propios; mantiene cerradas posventa, logística y saldo a favor. |
| Panel | Pantallas actuales de Pagos y Facturación con transporte por negocio; conserva la instalación individual al omitir `tenantId`. |

**No completa todavía la operación comercial SaaS.** La confirmación manual,
checkout público, cobros, recepción de webhooks, reembolsos, emisión y
sincronización fiscal, activación productiva, correo y descarga de documentos
oficiales siguen cerrados. Los trabajos globales continúan desactivados en SaaS.
`commercialReady` permanece en `false`.

La configuración fiscal se consulta; su edición, credenciales Factus, rangos,
activación y procesos de emisión necesitan el siguiente bloque. Este cambio no
mueve ni convierte los documentos actuales de Rosa Boutique.

## API y autoridad

Raíz: `/api/saas/tenants/:tenantId/finance`.
Cada petición valida sesión de base de datos, pertenencia vigente y permisos
propios. La función de propietario global no concede acceso a otro negocio.

| Método y ruta relativa | Función |
| --- | --- |
| GET `/context` | Preparación, capacidades y permisos del negocio. |
| POST `/initialize` | Preparación existente, exclusivamente por el propietario. |
| GET/PUT `/payment-settings` | Consultar/guardar borrador protegido de Pagos. |
| GET `/payment-attempts` | Historial propio; `state`, `orderId`, `page`, `limit`. |
| GET `/billing/summary` | Indicadores agregados del negocio. |
| GET `/billing/documents` y `/billing/credit-notes` | Documentos y notas registrados, paginados. |
| GET `/billing/pending-orders` | Pedidos propios pendientes de facturar; sin acción de emisión. |
| GET `/billing/settings` | Configuración fiscal redactada, sin mutación ni migración automática. |
| GET `/billing/reports` y `/billing/reports/export` | Reporte y CSV del período. |

El propietario y administrador reciben `settings:payments`, `payments:view`,
`billing:view` y `billing:download`. Este último permite el CSV en la API SaaS;
las rutas de documentos oficiales siguen cerradas. No reciben `billing:create`,
`billing:retry`, `billing:settings` ni confirmación manual de pago.
El miembro no obtiene permisos financieros.

El borrador exige explícitamente `active=false`, `mode=sandbox` y
`enableWebhook=false`. El servidor rechaza cualquier activación; no basta con
deshabilitar controles del navegador. Un intento registrado no cambia el estado
de pago del pedido. Las rutas no admitidas fallan antes de llamar proveedores.

## Persistencia, cifrado e índices

`PaymentAttempt` incorpora el negocio en consultas, escrituras e índices cuando
este bloque está activado. La referencia de un proveedor puede repetirse entre
negocios; la restricción de un único intento activo pertenece al negocio y pedido.
Los índices físicos se preparan mediante la herramienta de Catálogo ya existente.
Datos sin negocio o índices únicos globales incompatibles exigen revisión;
el arranque no los elimina ni reasigna automáticamente.

Las uniones de reportes y del historial filtran ambos lados por negocio.
Un intento relacionado con un pedido ajeno queda fuera del historial. Una
factura propia con una referencia errónea no puede recuperar importes, canal o
medio de pago del otro negocio. Los reportes conservan su cálculo canónico.

`PAYMENT_ENCRYPTION_KEY` es obligatoria para guardar secretos: mínimo 32 caracteres,
diferente de `JWT_SECRET` y `SAAS_SERVICE_SECRET`. No tiene valor predeterminado ni
se añade una clave al Blueprint. Debe conservarse fuera del repositorio y junto
con la estrategia de recuperación del entorno. Cambiarla sin migrar las
credenciales impide descifrarlas. Un secreto cifrado no puede copiarse entre
negocios o campos; tampoco se admite como credencial enviada por el navegador.
Los secretos en texto plano en un negocio SaaS requieren migración revisada.
La instalación individual mantiene su formato anterior.

La autoridad de configuración no hereda `PAYU_SIGNATURE_SECRET` del entorno
compartido al leer un negocio. Las consultas fiscales no leen `MailSettings`
global. Las respuestas SaaS excluyen payloads del proveedor, URLs almacenadas,
configuraciones históricas copiadas en facturas y metadatos de documentos.
Clientes 360 también elimina los enlaces fiscales mientras esa capacidad siga
cerrada.

## Panel, activación y validación

`AdminBillingPage` y `PagosSection` aceptan `tenantId` y utilizan
`TenantFinanceProvider`. Cada instancia tiene su API; cambiar negocio, identidad
o cerrar sesión desmonta resultados, búsqueda y credenciales sin guardar,
cancela solicitudes y vuelve a validar pertenencia. Un error no vuelve al
transporte global. La selección general de negocio y navegación SaaS sigue
perteneciendo a la etapa 4.

`SAAS_FINANCE_ENABLED=false` es el valor predeterminado y queda explícito en el
Blueprint existente. Activarlo requiere todas las variables de los bloques
anteriores y sus índices, en una base de desarrollo preparada. Render conserva
Free, sin disco y con las cinco variables SaaS desactivadas. No se crean recursos
ni negocios reales al ejecutar las pruebas.

```sh
npm --prefix backend run test:saas-finance
SAAS_FINANCE_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_finance_test_local?replicaSet=rs0' npm --prefix backend run test:saas-finance-integration
npm --prefix frontend run test:tenant-catalog
npm --prefix frontend run build
```

La integración exige MongoDB loopback y una base `saas_finance_test_*`.
Crea y elimina bases temporales, usa sesiones reales y un registro SaaS separado.
Verifica cifrado, pertenencia, concurrencia, aislamiento con el mismo operador,
referencias adversas, reportes y CSV, Clientes 360, índices físicos, rutas
cerradas y arranque del backend completo. Los proveedores no intervienen.
El workflow SaaS incorpora estas pruebas y la carga del adaptador en Docker.

Validación local completada: 14 resultados de integración financiera con MongoDB,
5 de configuración/permisos y 12 del transporte y pantallas nuevas. El conjunto
SaaS del panel suma 41 pruebas aprobadas; las pruebas de compatibilidad de
Facturación y detalle de Pedidos suman 168. Las integraciones anteriores
conservan 18 resultados en Pedidos, 16 en Clientes y 15 en Catálogo. También
aprobaron el cierre completo de Facturación (27 comprobaciones), autoridad de
Pagos, ledger, paridad de Order, límites de módulos, carga CommonJS, preparación
de hosting, YAML y compilación. Las imágenes Docker y los checks remotos se
verificarán después de publicar la rama; las pruebas locales no sustituyen ese
resultado.
