/* =====================================================================
   ServiConecta — db.js
   Base de datos del MVP. No necesita servidor: guarda todo en el
   navegador (localStorage) con un esquema RELACIONAL de 6 tablas:

     usuarios        (id, nombre, email UNICO, clave_hash, sal, rol, activo, creado_en)
     categorias      (id, clave UNICA, nombre, descripcion, icono)
     servicios       (id, slug UNICO, categoria_id -> categorias, nombre, ubicacion,
                      direccion, descripcion, activo, creado_en)
     requisitos      (id, servicio_id -> servicios, texto, orden)
     solicitudes     (id, usuario_id -> usuarios, servicio_id -> servicios, estado,
                      creado_en, actualizado_en)
     notificaciones  (id, usuario_id -> usuarios, solicitud_id -> solicitudes | null,
                      tipo, mensaje, leida, creado_en)

   Reglas de integridad que se hacen cumplir en este archivo:
   - Correo único; contraseña con sal + hash SHA-256 (nunca se guarda en claro).
   - No se borra una categoría que tenga servicios.
   - No se borra un servicio que tenga solicitudes (se puede ocultar con "activo").
   - Una persona no puede tener dos solicitudes vigentes del mismo servicio.
   - Los estados de una solicitud solo avanzan: pendiente -> en revisión ->
     aprobada | rechazada.
   - Cada cambio de estado genera su notificación para la persona.

   Todas las funciones devuelven { ok: true, ... } o { ok: false, error: '...' }.
   Cuando exista el servidor (fase MVC), cada función de aquí se reemplaza
   por una llamada a la API sin tocar las pantallas.
   ===================================================================== */
(() => {
  'use strict';

  const CLAVE_BD = 'serviconecta_bd_v1';
  const CLAVE_SESION = 'serviconecta_sesion_v1';
  const VERSION = 1;

  const ESTADOS = {
    pendiente:   'Pendiente',
    en_revision: 'En revisión',
    aprobada:    'Aprobada',
    rechazada:   'Rechazada'
  };
  const VIGENTES = ['pendiente', 'en_revision', 'aprobada'];
  const TRANSICIONES = {
    pendiente:   ['en_revision', 'aprobada', 'rechazada'],
    en_revision: ['aprobada', 'rechazada'],
    aprobada:    [],
    rechazada:   []
  };
  const ICONOS = ['salud', 'educacion', 'vivienda', 'empleo', 'general'];

  /* ---------- Almacenamiento (con respaldo en memoria) ---------- */
  const memoria = {};
  let almacen;
  let persistente = true;
  try {
    const prueba = '__sc_prueba__';
    globalThis.localStorage.setItem(prueba, prueba);
    globalThis.localStorage.removeItem(prueba);
    almacen = globalThis.localStorage;
  } catch (_) {
    persistente = false; // modo privado o bloqueado: los datos duran mientras la pestaña esté abierta
    almacen = {
      getItem: (k) => (k in memoria ? memoria[k] : null),
      setItem: (k, v) => { memoria[k] = String(v); },
      removeItem: (k) => { delete memoria[k]; }
    };
  }

  /* ---------- Hash SHA-256 síncrono (sin depender de crypto.subtle) ---------- */
  const sha256 = (() => {
    const primos = [];
    for (let n = 2; primos.length < 64; n++) {
      if (primos.every((p) => n % p !== 0)) primos.push(n);
    }
    const frac = (x) => (x - Math.floor(x)) * 4294967296;
    const K = primos.map((p) => Math.floor(frac(Math.cbrt(p))));
    const H0 = primos.slice(0, 8).map((p) => Math.floor(frac(Math.sqrt(p))));
    const rotar = (x, n) => (x >>> n) | (x << (32 - n));

    return (texto) => {
      const bytes = Array.from(new TextEncoder().encode(texto));
      const bits = bytes.length * 8;
      bytes.push(0x80);
      while (bytes.length % 64 !== 56) bytes.push(0);
      const alto = Math.floor(bits / 4294967296);
      const bajo = bits >>> 0;
      for (const v of [alto, bajo]) {
        bytes.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      }
      const H = H0.slice();
      const w = new Array(64);
      for (let i = 0; i < bytes.length; i += 64) {
        for (let t = 0; t < 16; t++) {
          w[t] = (bytes[i + t * 4] << 24) | (bytes[i + t * 4 + 1] << 16) | (bytes[i + t * 4 + 2] << 8) | bytes[i + t * 4 + 3];
        }
        for (let t = 16; t < 64; t++) {
          const s0 = rotar(w[t - 15], 7) ^ rotar(w[t - 15], 18) ^ (w[t - 15] >>> 3);
          const s1 = rotar(w[t - 2], 17) ^ rotar(w[t - 2], 19) ^ (w[t - 2] >>> 10);
          w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
        }
        let [a, b, c, d, e, f, g, h] = H;
        for (let t = 0; t < 64; t++) {
          const S1 = rotar(e, 6) ^ rotar(e, 11) ^ rotar(e, 25);
          const ch = (e & f) ^ (~e & g);
          const t1 = (h + S1 + ch + K[t] + w[t]) | 0;
          const S0 = rotar(a, 2) ^ rotar(a, 13) ^ rotar(a, 22);
          const maj = (a & b) ^ (a & c) ^ (b & c);
          const t2 = (S0 + maj) | 0;
          h = g; g = f; f = e; e = (d + t1) | 0;
          d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
        H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
      }
      return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
    };
  })();

  const crearSal = () => {
    let s = '';
    for (let i = 0; i < 4; i++) s += Math.floor(Math.random() * 4294967296).toString(16).padStart(8, '0');
    return s;
  };
  const hashClave = (clave, sal) => {
    let h = sha256(`${sal}:${clave}`);
    for (let i = 0; i < 1500; i++) h = sha256(`${h}${sal}`); // estiramiento: encarece los intentos por fuerza bruta
    return h;
  };

  /* ---------- Utilidades ---------- */
  const ahora = () => new Date().toISOString();
  const ok = (extra = {}) => ({ ok: true, ...extra });
  const fallo = (error) => ({ ok: false, error });
  const normalizar = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const limpiar = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const esCorreo = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c);
  const crearSlug = (texto, existentes) => {
    const base = normalizar(texto).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
    let slug = base;
    let n = 2;
    while (existentes.includes(slug)) slug = `${base}-${n++}`;
    return slug;
  };
  const publico = (u) => (u ? { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, activo: u.activo, creado_en: u.creado_en } : null);

  /* ---------- Lectura / escritura de la base ---------- */
  function leer() {
    try {
      const bruto = almacen.getItem(CLAVE_BD);
      if (bruto) {
        const bd = JSON.parse(bruto);
        if (bd && bd.version === VERSION && Array.isArray(bd.usuarios) && Array.isArray(bd.servicios)) return bd;
      }
    } catch (_) { /* base dañada: se vuelve a sembrar */ }
    const nueva = sembrar();
    guardar(nueva);
    return nueva;
  }

  function guardar(bd) {
    almacen.setItem(CLAVE_BD, JSON.stringify(bd));
  }

  const siguienteId = (bd, tabla) => (bd.seq[tabla] = (bd.seq[tabla] || 0) + 1);

  /* ---------- Datos iniciales ---------- */
  function sembrar() {
    const bd = {
      version: VERSION,
      seq: {},
      usuarios: [], categorias: [], servicios: [], requisitos: [], solicitudes: [], notificaciones: []
    };

    const usuario = (nombre, email, clave, rol, creado) => {
      const sal = crearSal();
      const u = { id: siguienteId(bd, 'usuarios'), nombre, email, clave_hash: hashClave(clave, sal), sal, rol, activo: true, creado_en: creado };
      bd.usuarios.push(u);
      return u;
    };
    usuario('Administración ServiConecta', 'admin@serviconecta.co', 'Admin12345', 'admin', '2026-11-01T08:00:00.000Z');
    const ana = usuario('Ana Pérez', 'usuario@serviconecta.co', 'Usuario12345', 'usuario', '2026-11-10T09:00:00.000Z');

    const cats = [
      ['salud', 'Salud', 'Centros de salud, vacunación y consultas médicas gratuitas.'],
      ['educacion', 'Educación', 'Becas, alfabetización y apoyo para seguir estudiando.'],
      ['vivienda', 'Vivienda', 'Subsidios de mejoramiento y asesoría de arriendo.'],
      ['empleo', 'Empleo', 'Orientación laboral y rutas de formación para trabajar.']
    ];
    cats.forEach(([clave, nombre, descripcion]) =>
      bd.categorias.push({ id: siguienteId(bd, 'categorias'), clave, nombre, descripcion, icono: clave }));
    const catId = (clave) => bd.categorias.find((c) => c.clave === clave).id;

    const servicios = [
      ['centro-salud-norte', 'salud', 'Centro de Salud Comunitario Norte', 'Barrio Norte', 'Calle 10 #5-30, Barrio Norte',
        'Atención médica gratuita para la comunidad, con horarios de atención de lunes a viernes.',
        ['Documento de identidad', 'Comprobante de residencia en la zona', 'Registro previo en la plataforma']],
      ['vacunacion-infantil', 'salud', 'Programa de Vacunación Infantil', 'Centro', 'Calle 15 #8-12, Centro',
        'Vacunas del esquema oficial para niñas y niños menores de 6 años.',
        ['Documento de identidad del adulto acompañante', 'Carné de vacunación de la niña o el niño', 'Registro previo en la plataforma']],
      ['consultas-gratuitas', 'salud', 'Consultas Médicas Gratuitas', 'Barrio Sur', 'Carrera 22 #30-4, Barrio Sur',
        'Consulta de medicina general sin costo, con cita previa.',
        ['Documento de identidad', 'Comprobante de residencia en la zona', 'Registro previo en la plataforma']],
      ['becas-municipales', 'educacion', 'Becas de Estudio Municipales', 'Centro', 'Carrera 9 #12-20, Centro',
        'Apoyo económico para estudiantes de bajos recursos que cursan estudios técnicos o universitarios.',
        ['Documento de identidad', 'Certificado de matrícula o de admisión', 'Comprobante de ingresos del hogar']],
      ['alfabetizacion-adultos', 'educacion', 'Alfabetización para Adultos', 'Barrio Sur', 'Calle 28 #19-45, Barrio Sur',
        'Clases gratuitas de lectura, escritura y matemáticas básicas en horario nocturno.',
        ['Documento de identidad', 'Tener 18 años o más', 'Registro previo en la plataforma']],
      ['mejoramiento-vivienda', 'vivienda', 'Subsidio de Mejoramiento de Vivienda', 'Barrio Norte', 'Calle 12 #3-18, Barrio Norte',
        'Apoyo para reparar techos, pisos, baños y cocinas en viviendas de familias con pocos recursos.',
        ['Documento de identidad', 'Escritura o certificado de tradición de la vivienda', 'Comprobante de ingresos del hogar']],
      ['arriendo-social', 'vivienda', 'Asesoría para Arriendo Social', 'Centro', 'Carrera 8 #14-02, Centro',
        'Orientación sobre contratos de arriendo, derechos y programas de ayuda para pagar el arriendo.',
        ['Documento de identidad', 'Contrato de arriendo vigente, si lo tienes', 'Registro previo en la plataforma']],
      ['ruta-empleo', 'empleo', 'Ruta de Empleo y Formación', 'Centro', 'Calle 20 #10-33, Centro',
        'Cursos cortos y acompañamiento para encontrar trabajo formal.',
        ['Documento de identidad', 'Hoja de vida (el equipo te ayuda a hacerla)', 'Registro previo en la plataforma']],
      ['orientacion-laboral', 'empleo', 'Orientación Laboral Gratuita', 'Barrio Norte', 'Calle 9 #6-41, Barrio Norte',
        'Asesoría personal para preparar entrevistas y buscar vacantes.',
        ['Documento de identidad', 'Un teléfono o correo de contacto', 'Registro previo en la plataforma']]
    ];
    servicios.forEach(([slug, cat, nombre, ubicacion, direccion, descripcion, reqs]) => {
      const s = { id: siguienteId(bd, 'servicios'), slug, categoria_id: catId(cat), nombre, ubicacion, direccion, descripcion, activo: true, creado_en: '2026-11-01T08:00:00.000Z' };
      bd.servicios.push(s);
      reqs.forEach((texto, i) => bd.requisitos.push({ id: siguienteId(bd, 'requisitos'), servicio_id: s.id, texto, orden: i + 1 }));
    });
    const sv = (slug) => bd.servicios.find((s) => s.slug === slug);

    // Historial de demostración para la cuenta de Ana (mismo contenido que tenía la maqueta)
    const soli = (slug, estado, fecha) => {
      const r = { id: siguienteId(bd, 'solicitudes'), usuario_id: ana.id, servicio_id: sv(slug).id, estado, creado_en: fecha, actualizado_en: fecha };
      bd.solicitudes.push(r);
      return r;
    };
    const noti = (solicitud, tipo, mensaje, fecha) =>
      bd.notificaciones.push({ id: siguienteId(bd, 'notificaciones'), usuario_id: ana.id, solicitud_id: solicitud ? solicitud.id : null, tipo, mensaje, leida: false, creado_en: fecha });

    const r1 = soli('centro-salud-norte', 'aprobada', '2026-11-19T10:00:00.000Z');
    const r2 = soli('vacunacion-infantil', 'en_revision', '2026-11-18T10:00:00.000Z');
    noti(r1, 'ok', 'Tu solicitud para «Centro de Salud Comunitario Norte» fue aprobada.', '2026-11-19T10:00:00.000Z');
    noti(r2, 'revision', 'Tu solicitud para «Programa de Vacunación Infantil» está en revisión.', '2026-11-18T10:00:00.000Z');
    noti(null, 'info', 'Hay un servicio nuevo en la categoría Educación.', '2026-11-17T10:00:00.000Z');
    return bd;
  }

  /* ---------- Armado de objetos con sus relaciones ---------- */
  function armarServicio(bd, s) {
    const categoria = bd.categorias.find((c) => c.id === s.categoria_id) || null;
    return {
      ...s,
      categoria,
      requisitos: bd.requisitos.filter((r) => r.servicio_id === s.id).sort((a, b) => a.orden - b.orden).map((r) => r.texto)
    };
  }
  function armarSolicitud(bd, r) {
    const servicio = bd.servicios.find((s) => s.id === r.servicio_id);
    const usuario = bd.usuarios.find((u) => u.id === r.usuario_id);
    return { ...r, estado_texto: ESTADOS[r.estado], servicio: servicio ? armarServicio(bd, servicio) : null, usuario: publico(usuario) };
  }

  /* =====================================================================
     SESIÓN Y CUENTAS
     ===================================================================== */
  function registrar({ nombre, email, password }) {
    const bd = leer();
    nombre = limpiar(nombre);
    email = limpiar(email).toLowerCase();
    if (nombre.length < 3) return fallo('Escribe tu nombre completo (mínimo 3 letras).');
    if (!esCorreo(email)) return fallo('El correo debe tener este formato: nombre@ejemplo.com.');
    if (!password || password.length < 8) return fallo('La contraseña debe tener al menos 8 caracteres.');
    if (bd.usuarios.some((u) => u.email === email)) return fallo('Ya existe una cuenta con este correo. Inicia sesión o usa otro correo.');
    const sal = crearSal();
    const u = { id: siguienteId(bd, 'usuarios'), nombre, email, clave_hash: hashClave(password, sal), sal, rol: 'usuario', activo: true, creado_en: ahora() };
    bd.usuarios.push(u);
    guardar(bd);
    return ok({ usuario: publico(u) });
  }

  function iniciarSesion(email, password) {
    const bd = leer();
    email = limpiar(email).toLowerCase();
    const u = bd.usuarios.find((x) => x.email === email);
    // Mismo mensaje para correo inexistente y clave errónea: no revela qué correos existen.
    if (!u || u.clave_hash !== hashClave(password || '', u.sal)) return fallo('El correo o la contraseña no son correctos. Revísalos e inténtalo de nuevo.');
    if (!u.activo) return fallo('Tu cuenta está desactivada. Comunícate con la administración.');
    almacen.setItem(CLAVE_SESION, String(u.id));
    return ok({ usuario: publico(u) });
  }

  function cerrarSesion() { almacen.removeItem(CLAVE_SESION); return ok(); }

  function usuarioActual() {
    const id = Number(almacen.getItem(CLAVE_SESION));
    if (!id) return null;
    const u = leer().usuarios.find((x) => x.id === id);
    if (!u || !u.activo) { almacen.removeItem(CLAVE_SESION); return null; }
    return publico(u);
  }

  /* =====================================================================
     CATEGORÍAS
     ===================================================================== */
  const listarCategorias = () => leer().categorias.slice().sort((a, b) => a.id - b.id);
  const obtenerCategoria = (clave) => leer().categorias.find((c) => c.clave === clave) || null;

  function validarCategoria(d) {
    d.nombre = limpiar(d.nombre);
    d.descripcion = limpiar(d.descripcion);
    if (d.nombre.length < 3) return 'El nombre debe tener al menos 3 letras.';
    if (d.descripcion.length < 10) return 'Escribe una descripción de al menos 10 caracteres.';
    if (!ICONOS.includes(d.icono)) d.icono = 'general';
    return '';
  }

  function crearCategoria(datos) {
    const bd = leer();
    const d = { ...datos };
    const e = validarCategoria(d);
    if (e) return fallo(e);
    if (bd.categorias.some((c) => normalizar(c.nombre) === normalizar(d.nombre))) return fallo('Ya existe una categoría con ese nombre.');
    const c = { id: siguienteId(bd, 'categorias'), clave: crearSlug(d.nombre, bd.categorias.map((x) => x.clave)), nombre: d.nombre, descripcion: d.descripcion, icono: d.icono };
    bd.categorias.push(c);
    guardar(bd);
    return ok({ categoria: c });
  }

  function actualizarCategoria(id, datos) {
    const bd = leer();
    const c = bd.categorias.find((x) => x.id === id);
    if (!c) return fallo('La categoría ya no existe.');
    const d = { ...datos };
    const e = validarCategoria(d);
    if (e) return fallo(e);
    if (bd.categorias.some((x) => x.id !== id && normalizar(x.nombre) === normalizar(d.nombre))) return fallo('Ya existe otra categoría con ese nombre.');
    Object.assign(c, { nombre: d.nombre, descripcion: d.descripcion, icono: d.icono }); // la clave no cambia: los enlaces siguen funcionando
    guardar(bd);
    return ok({ categoria: c });
  }

  function eliminarCategoria(id) {
    const bd = leer();
    const c = bd.categorias.find((x) => x.id === id);
    if (!c) return fallo('La categoría ya no existe.');
    if (bd.servicios.some((s) => s.categoria_id === id)) return fallo('No se puede eliminar: la categoría todavía tiene servicios. Muévelos o elimínalos primero.');
    bd.categorias = bd.categorias.filter((x) => x.id !== id);
    guardar(bd);
    return ok();
  }

  /* =====================================================================
     SERVICIOS
     ===================================================================== */
  function buscarServicios({ categoria = '', q = '', ubicacion = '', incluirInactivos = false } = {}) {
    const bd = leer();
    const nq = normalizar(q);
    const nu = normalizar(ubicacion);
    return bd.servicios
      .filter((s) => incluirInactivos || s.activo)
      .map((s) => armarServicio(bd, s))
      .filter((s) =>
        (!categoria || (s.categoria && s.categoria.clave === categoria)) &&
        (!nu || normalizar(`${s.ubicacion} ${s.direccion}`).includes(nu)) &&
        (!nq || normalizar(`${s.nombre} ${s.descripcion} ${s.categoria ? s.categoria.nombre : ''}`).includes(nq)))
      .sort((a, b) => a.id - b.id);
  }

  function obtenerServicio(slug) {
    const bd = leer();
    const s = bd.servicios.find((x) => x.slug === slug);
    return s ? armarServicio(bd, s) : null;
  }

  function validarServicio(bd, d) {
    d.nombre = limpiar(d.nombre);
    d.ubicacion = limpiar(d.ubicacion);
    d.direccion = limpiar(d.direccion);
    d.descripcion = limpiar(d.descripcion);
    d.categoria_id = Number(d.categoria_id);
    d.requisitos = (Array.isArray(d.requisitos) ? d.requisitos : String(d.requisitos || '').split('\n')).map(limpiar).filter(Boolean);
    if (d.nombre.length < 5) return 'El nombre debe tener al menos 5 caracteres.';
    if (!bd.categorias.some((c) => c.id === d.categoria_id)) return 'Elige una categoría válida.';
    if (d.ubicacion.length < 3) return 'Escribe el barrio o la ciudad.';
    if (d.direccion.length < 5) return 'Escribe la dirección completa.';
    if (d.descripcion.length < 15) return 'La descripción debe tener al menos 15 caracteres.';
    if (!d.requisitos.length) return 'Agrega al menos un requisito.';
    return '';
  }

  function guardarRequisitos(bd, servicioId, lista) {
    bd.requisitos = bd.requisitos.filter((r) => r.servicio_id !== servicioId);
    lista.forEach((texto, i) => bd.requisitos.push({ id: siguienteId(bd, 'requisitos'), servicio_id: servicioId, texto, orden: i + 1 }));
  }

  function crearServicio(datos) {
    const bd = leer();
    const d = { ...datos };
    const e = validarServicio(bd, d);
    if (e) return fallo(e);
    if (bd.servicios.some((s) => normalizar(s.nombre) === normalizar(d.nombre))) return fallo('Ya existe un servicio con ese nombre.');
    const s = {
      id: siguienteId(bd, 'servicios'), slug: crearSlug(d.nombre, bd.servicios.map((x) => x.slug)),
      categoria_id: d.categoria_id, nombre: d.nombre, ubicacion: d.ubicacion, direccion: d.direccion,
      descripcion: d.descripcion, activo: d.activo !== false, creado_en: ahora()
    };
    bd.servicios.push(s);
    guardarRequisitos(bd, s.id, d.requisitos);
    if (s.activo) {
      const cat = bd.categorias.find((c) => c.id === s.categoria_id);
      bd.usuarios.filter((u) => u.rol === 'usuario' && u.activo).forEach((u) =>
        bd.notificaciones.push({ id: siguienteId(bd, 'notificaciones'), usuario_id: u.id, solicitud_id: null, tipo: 'info',
          mensaje: `Hay un servicio nuevo en la categoría ${cat.nombre}: «${s.nombre}».`, leida: false, creado_en: ahora() }));
    }
    guardar(bd);
    return ok({ servicio: armarServicio(bd, s) });
  }

  function actualizarServicio(id, datos) {
    const bd = leer();
    const s = bd.servicios.find((x) => x.id === id);
    if (!s) return fallo('El servicio ya no existe.');
    const d = { ...datos };
    const e = validarServicio(bd, d);
    if (e) return fallo(e);
    if (bd.servicios.some((x) => x.id !== id && normalizar(x.nombre) === normalizar(d.nombre))) return fallo('Ya existe otro servicio con ese nombre.');
    Object.assign(s, { categoria_id: d.categoria_id, nombre: d.nombre, ubicacion: d.ubicacion, direccion: d.direccion, descripcion: d.descripcion, activo: d.activo !== false });
    guardarRequisitos(bd, id, d.requisitos);
    guardar(bd);
    return ok({ servicio: armarServicio(bd, s) });
  }

  function eliminarServicio(id) {
    const bd = leer();
    if (!bd.servicios.some((x) => x.id === id)) return fallo('El servicio ya no existe.');
    if (bd.solicitudes.some((r) => r.servicio_id === id)) return fallo('No se puede eliminar: tiene solicitudes registradas. Edítalo y desmarca «Visible al público» para ocultarlo.');
    bd.servicios = bd.servicios.filter((x) => x.id !== id);
    bd.requisitos = bd.requisitos.filter((r) => r.servicio_id !== id);
    guardar(bd);
    return ok();
  }

  /* =====================================================================
     SOLICITUDES
     ===================================================================== */
  function crearSolicitud(usuarioId, servicioId) {
    const bd = leer();
    const u = bd.usuarios.find((x) => x.id === usuarioId);
    const s = bd.servicios.find((x) => x.id === servicioId);
    if (!u) return fallo('Debes iniciar sesión para solicitar un servicio.');
    if (u.rol === 'admin') return fallo('Las cuentas administradoras no envían solicitudes.');
    if (!s || !s.activo) return fallo('Este servicio ya no está disponible.');
    if (bd.solicitudes.some((r) => r.usuario_id === usuarioId && r.servicio_id === servicioId && VIGENTES.includes(r.estado)))
      return fallo('Ya tienes una solicitud vigente para este servicio.');
    const t = ahora();
    const r = { id: siguienteId(bd, 'solicitudes'), usuario_id: usuarioId, servicio_id: servicioId, estado: 'pendiente', creado_en: t, actualizado_en: t };
    bd.solicitudes.push(r);
    bd.notificaciones.push({ id: siguienteId(bd, 'notificaciones'), usuario_id: usuarioId, solicitud_id: r.id, tipo: 'revision',
      mensaje: `Recibimos tu solicitud para «${s.nombre}». Está pendiente de revisión.`, leida: false, creado_en: t });
    guardar(bd);
    return ok({ solicitud: armarSolicitud(bd, r) });
  }

  /** Solicitud vigente (o la última) de una persona para un servicio. */
  function solicitudDe(usuarioId, servicioId) {
    const bd = leer();
    const lista = bd.solicitudes.filter((r) => r.usuario_id === usuarioId && r.servicio_id === servicioId);
    const r = lista.find((x) => VIGENTES.includes(x.estado)) || lista[lista.length - 1];
    return r ? armarSolicitud(bd, r) : null;
  }

  function listarSolicitudes({ usuarioId = null, estado = '' } = {}) {
    const bd = leer();
    return bd.solicitudes
      .filter((r) => (!usuarioId || r.usuario_id === usuarioId) && (!estado || r.estado === estado))
      .map((r) => armarSolicitud(bd, r))
      .sort((a, b) => (a.creado_en < b.creado_en ? 1 : -1));
  }

  function cambiarEstadoSolicitud(id, nuevo) {
    const bd = leer();
    const r = bd.solicitudes.find((x) => x.id === id);
    if (!r) return fallo('La solicitud ya no existe.');
    if (!ESTADOS[nuevo]) return fallo('Estado no válido.');
    if (!TRANSICIONES[r.estado].includes(nuevo)) return fallo(`No se puede pasar de «${ESTADOS[r.estado]}» a «${ESTADOS[nuevo]}».`);
    const s = bd.servicios.find((x) => x.id === r.servicio_id);
    const textos = {
      en_revision: ['revision', `Tu solicitud para «${s.nombre}» está en revisión.`],
      aprobada:    ['ok', `Tu solicitud para «${s.nombre}» fue aprobada.`],
      rechazada:   ['rechazada', `Tu solicitud para «${s.nombre}» no fue aprobada. Revisa los requisitos y, si quieres, vuelve a solicitarla.`]
    };
    r.estado = nuevo;
    r.actualizado_en = ahora();
    const [tipo, mensaje] = textos[nuevo];
    bd.notificaciones.push({ id: siguienteId(bd, 'notificaciones'), usuario_id: r.usuario_id, solicitud_id: r.id, tipo, mensaje, leida: false, creado_en: r.actualizado_en });
    guardar(bd);
    return ok({ solicitud: armarSolicitud(bd, r) });
  }

  /* =====================================================================
     NOTIFICACIONES
     ===================================================================== */
  const listarNotificaciones = (usuarioId) =>
    leer().notificaciones.filter((n) => n.usuario_id === usuarioId).sort((a, b) => (a.creado_en < b.creado_en ? 1 : a.creado_en > b.creado_en ? -1 : b.id - a.id));

  const contarNoLeidas = (usuarioId) => leer().notificaciones.filter((n) => n.usuario_id === usuarioId && !n.leida).length;

  function marcarLeida(id, usuarioId) {
    const bd = leer();
    const n = bd.notificaciones.find((x) => x.id === id && x.usuario_id === usuarioId);
    if (!n) return fallo('La notificación ya no existe.');
    n.leida = true;
    guardar(bd);
    return ok();
  }

  function marcarTodasLeidas(usuarioId) {
    const bd = leer();
    bd.notificaciones.forEach((n) => { if (n.usuario_id === usuarioId) n.leida = true; });
    guardar(bd);
    return ok();
  }

  /* =====================================================================
     USUARIOS (administración) Y ESTADÍSTICAS
     ===================================================================== */
  const listarUsuarios = () => leer().usuarios.map(publico).sort((a, b) => a.id - b.id);

  function modificarUsuario(id, actorId, cambio) {
    const bd = leer();
    const u = bd.usuarios.find((x) => x.id === id);
    if (!u) return fallo('La cuenta ya no existe.');
    if (id === actorId) return fallo('No puedes cambiar tu propia cuenta desde aquí.');
    cambio(u);
    if (!bd.usuarios.some((x) => x.rol === 'admin' && x.activo)) return fallo('Debe quedar al menos una cuenta administradora activa.');
    guardar(bd);
    return ok({ usuario: publico(u) });
  }
  const cambiarRol = (id, rol, actorId) => (['usuario', 'admin'].includes(rol) ? modificarUsuario(id, actorId, (u) => { u.rol = rol; }) : fallo('Rol no válido.'));
  const cambiarActivo = (id, activo, actorId) => modificarUsuario(id, actorId, (u) => { u.activo = !!activo; });

  function estadisticas() {
    const bd = leer();
    const porEstado = Object.fromEntries(Object.keys(ESTADOS).map((e) => [e, bd.solicitudes.filter((r) => r.estado === e).length]));
    return {
      usuarios: bd.usuarios.filter((u) => u.rol === 'usuario').length,
      serviciosActivos: bd.servicios.filter((s) => s.activo).length,
      categorias: bd.categorias.length,
      solicitudes: bd.solicitudes.length,
      porEstado,
      porServicio: bd.servicios
        .map((s) => ({ nombre: s.nombre, total: bd.solicitudes.filter((r) => r.servicio_id === s.id).length }))
        .sort((a, b) => b.total - a.total)
    };
  }

  function reiniciar() {
    guardar(sembrar());
    almacen.removeItem(CLAVE_SESION);
    return ok();
  }

  leer(); // crea la base con los datos iniciales la primera vez

  globalThis.ServiDB = {
    ESTADOS, TRANSICIONES, ICONOS, persistente,
    registrar, iniciarSesion, cerrarSesion, usuarioActual,
    listarCategorias, obtenerCategoria, crearCategoria, actualizarCategoria, eliminarCategoria,
    buscarServicios, obtenerServicio, crearServicio, actualizarServicio, eliminarServicio,
    crearSolicitud, solicitudDe, listarSolicitudes, cambiarEstadoSolicitud,
    listarNotificaciones, contarNoLeidas, marcarLeida, marcarTodasLeidas,
    listarUsuarios, cambiarRol, cambiarActivo, estadisticas, reiniciar,
    _sha256: sha256
  };
})();
