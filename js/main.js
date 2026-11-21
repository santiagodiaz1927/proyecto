/* =====================================================================
   ServiConecta — main.js (MVP con base de datos en el navegador)
   Cada pantalla se identifica con <body data-pagina="...">.
   Los datos viven en js/db.js (objeto global ServiDB). Este archivo solo
   dibuja las pantallas y conecta los botones con la base de datos.

   Accesibilidad (se mantiene del prototipo):
   - Sin alert(): los mensajes aparecen en la página (role="status"/"alert").
   - Los errores se asocian al campo (aria-invalid + aria-describedby),
     se resumen arriba con enlaces y NO borran lo que la persona escribió.
   - Tras cada acción, el foco se mueve al mensaje correspondiente.
   ===================================================================== */
(() => {
  'use strict';

  const DB = globalThis.ServiDB;
  const pagina = document.body.dataset.pagina;
  const enRaiz = pagina === 'inicio';
  const RUTA_INICIO = enRaiz ? 'index.html' : '../index.html';
  const VIGENTES = ['pendiente', 'en_revision', 'aprobada'];

  /* ---------- Utilidades ---------- */
  const $ = (selector, raiz = document) => raiz.querySelector(selector);
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  const fecha = (iso) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

  /** Crea un elemento con texto seguro (textContent, nunca innerHTML con datos). */
  function el(etiqueta, atributos = {}, ...hijos) {
    const nodo = document.createElement(etiqueta);
    for (const [clave, valor] of Object.entries(atributos)) {
      if (valor === false || valor == null) continue;
      if (clave === 'class') nodo.className = valor;
      else if (clave === 'text') nodo.textContent = valor;
      else nodo.setAttribute(clave, valor === true ? '' : valor);
    }
    hijos.forEach((h) => nodo.append(h));
    return nodo;
  }

  /** Íconos: son texto fijo escrito aquí (no vienen de la base), por eso es seguro usar template. */
  function svg(interior) {
    const t = document.createElement('template');
    t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${interior}</svg>`;
    return t.content.firstChild;
  }
  const ICONO_CATEGORIA = {
    salud: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
    educacion: '<path d="M12 6.5C10.5 5 8 4.5 3 4.5v14c5 0 7.5.5 9 2 1.5-1.5 4-2 9-2v-14c-5 0-7.5.5-9 2z"/><path d="M12 6.5v14"/>',
    vivienda: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-6h4v6"/>',
    empleo: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
    general: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'
  };
  const ICONO_ESTADO = {
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/>',
    revision: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    info: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>',
    rechazada: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>'
  };

  /** Tarjeta de servicio reutilizada en buscador y categoría. */
  function itemServicio(s) {
    return el('li', { class: 'servicio' },
      el('h3', {}, el('a', { href: `servicio.html?id=${encodeURIComponent(s.slug)}`, text: s.nombre })),
      el('p', { class: 'meta' },
        el('span', { class: 'etiqueta etiqueta-cat', text: s.categoria ? s.categoria.nombre : 'Sin categoría' }),
        el('span', {}, el('span', { class: 'solo-lectores', text: 'Ubicación: ' }), s.direccion)
      ),
      el('p', { text: s.descripcion })
    );
  }

  function llenarCategorias(select, conTodas = true) {
    const actual = select.value;
    select.replaceChildren();
    if (conTodas) select.append(el('option', { value: '', text: 'Todas las categorías' }));
    DB.listarCategorias().forEach((c) => select.append(el('option', { value: c.clave, text: c.nombre })));
    select.value = actual;
  }

  /* =====================================================================
     SESIÓN: menú según quién está dentro
     Sin sesión: Iniciar sesión + Registrarse. Con sesión: esos botones
     desaparecen y aparece "Cerrar sesión".
     ===================================================================== */
  function pintarNav() {
    const lista = $('.nav-principal ul');
    if (!lista) return;
    const u = DB.usuarioActual();
    const actual = { inicio: 'inicio', buscador: 'buscador', categoria: 'buscador', servicio: 'buscador', faq: 'faq',
      login: 'login', registro: 'registro', notificaciones: 'notificaciones', admin: 'admin' }[pagina];
    const base = enRaiz ? 'pages/' : '';
    const item = (id, texto, href, clase) =>
      el('li', {}, el('a', { href, class: clase || false, 'aria-current': id === actual ? 'page' : false, text: texto }));

    const items = [
      item('inicio', 'Inicio', RUTA_INICIO),
      item('buscador', 'Buscar servicios', `${base}buscador.html`),
      item('faq', 'Preguntas frecuentes', `${base}faq.html`)
    ];

    if (!u) {
      items.push(item('login', 'Iniciar sesión', `${base}login.html`));
      items.push(item('registro', 'Registrarse', `${base}registro.html`, 'nav-destacado'));
    } else {
      if (u.rol === 'admin') {
        items.push(item('admin', 'Panel administrativo', `${base}admin.html`));
      } else {
        const li = item('notificaciones', 'Notificaciones', `${base}notificaciones.html`);
        const n = DB.contarNoLeidas(u.id);
        if (n > 0) li.firstChild.append(el('span', { class: 'insignia' }, String(n), el('span', { class: 'solo-lectores', text: ` sin leer` })));
        items.push(li);
      }
      items.push(el('li', {}, el('span', { class: 'nav-usuario', text: `Hola, ${u.nombre.split(' ')[0]}` })));
      const salir = el('button', { type: 'button', class: 'nav-salir', text: 'Cerrar sesión' });
      salir.addEventListener('click', () => { DB.cerrarSesion(); location.href = RUTA_INICIO; });
      items.push(el('li', {}, salir));
    }
    lista.replaceChildren(...items);
  }

  /** Solo se puede entrar a login con una ruta interna sencilla (evita redirecciones a otros sitios). */
  function destinoSeguro(valor) {
    return /^[a-z]+\.html(\?[A-Za-z0-9=&%_.-]*)?$/.test(valor || '') ? valor : '';
  }
  function irALogin(destino) {
    location.replace(`login.html?siguiente=${encodeURIComponent(destino)}`);
  }

  /* =====================================================================
     FORMULARIOS: login y registro
     ===================================================================== */
  const REGLAS = {
    nombre: (v) => (v.trim().length < 3 ? 'Escribe tu nombre completo (mínimo 3 letras).' : ''),
    email: (v) => {
      if (!v.trim()) return 'Escribe tu correo electrónico.';
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
        ? '' : 'El correo debe tener este formato: nombre@ejemplo.com.';
    },
    password: (v, form) => {
      if (!v) return 'Escribe tu contraseña.';
      if (form.dataset.formulario === 'registro' && v.length < 8)
        return 'La contraseña debe tener al menos 8 caracteres.';
      return '';
    },
    password2: (v, form) => {
      if (!v) return 'Repite la contraseña para confirmarla.';
      return v !== $('#password', form).value ? 'Las contraseñas no coinciden. Escríbelas de nuevo.' : '';
    }
  };

  function limpiarError(input) {
    const previo = document.getElementById(`${input.id}-error`);
    if (previo) previo.remove();
    input.removeAttribute('aria-invalid');
    const pista = document.getElementById(`${input.id}-pista`);
    if (pista) input.setAttribute('aria-describedby', pista.id);
    else input.removeAttribute('aria-describedby');
  }

  function mostrarError(input, mensaje) {
    limpiarError(input);
    const campo = input.closest('.campo');
    const error = el('p', { class: 'error', id: `${input.id}-error` },
      el('span', { class: 'solo-lectores', text: 'Error: ' }), mensaje);
    campo.insertBefore(error, input.closest('.campo-clave') || input);
    input.setAttribute('aria-invalid', 'true');
    const pista = document.getElementById(`${input.id}-pista`);
    input.setAttribute('aria-describedby', pista ? `${error.id} ${pista.id}` : error.id);
  }

  function validarCampo(input, form) {
    const regla = REGLAS[input.id];
    const mensaje = regla ? regla(input.value, form) : '';
    if (mensaje) mostrarError(input, mensaje); else limpiarError(input);
    return mensaje;
  }

  /** Botón "Mostrar/Ocultar" para contraseñas (ayuda a quien se equivoca al teclear). */
  function agregarVerClave(input) {
    const envoltura = el('div', { class: 'campo-clave' });
    input.parentNode.insertBefore(envoltura, input);
    envoltura.append(input);
    const boton = el('button', { type: 'button', class: 'boton boton-secundario',
      'aria-controls': input.id, 'aria-label': 'Mostrar contraseña', text: 'Mostrar' });
    boton.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      boton.textContent = visible ? 'Ocultar' : 'Mostrar';
      boton.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
    envoltura.append(boton);
  }

  /** Resumen de errores arriba del formulario, con enlaces a cada campo. */
  function mostrarResumen(form, errores) {
    form.querySelector('.resumen-errores')?.remove();
    const lista = el('ul');
    errores.forEach(({ input, mensaje }) => {
      const enlace = el('a', { href: `#${input.id}`, text: mensaje });
      enlace.addEventListener('click', (ev) => { ev.preventDefault(); input.focus(); });
      lista.append(el('li', {}, enlace));
    });
    const resumen = el('div', { class: 'resumen-errores', tabindex: '-1', role: 'group', 'aria-labelledby': 'titulo-errores' },
      el('h2', { id: 'titulo-errores', text: errores.length === 1 ? 'Hay 1 dato por corregir' : `Hay ${errores.length} datos por corregir` }),
      lista);
    form.prepend(resumen);
    resumen.focus();
  }

  function iniciarFormulario(form) {
    form.noValidate = true; // los mensajes los damos nosotros, en lenguaje claro
    form.querySelectorAll('input[type="password"]').forEach(agregarVerClave);

    form.addEventListener('input', (e) => {
      if (e.target.getAttribute('aria-invalid') === 'true') validarCampo(e.target, form);
    });
    form.addEventListener('focusout', (e) => {
      if (e.target.matches('input') && e.target.value) validarCampo(e.target, form);
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      form.querySelector('.resumen-errores')?.remove();

      const errores = [];
      form.querySelectorAll('input').forEach((input) => {
        const mensaje = validarCampo(input, form);
        if (mensaje) errores.push({ input, mensaje });
      });
      if (errores.length) { mostrarResumen(form, errores); return; } // los datos escritos se conservan

      if (form.dataset.formulario === 'registro') procesarRegistro(form);
      else procesarLogin(form);
    });
  }

  function procesarLogin(form) {
    const email = $('#email', form);
    const r = DB.iniciarSesion(email.value, $('#password', form).value);
    if (!r.ok) { mostrarResumen(form, [{ input: email, mensaje: r.error }]); return; }
    try { sessionStorage.setItem('sc_bienvenida', r.usuario.nombre); } catch (_) { /* sin sessionStorage no hay saludo, nada más */ }
    // Después de entrar se va al inicio (o a la página que la persona quería ver antes de iniciar sesión).
    const siguiente = destinoSeguro(new URLSearchParams(location.search).get('siguiente'));
    location.href = siguiente || RUTA_INICIO;
  }

  function procesarRegistro(form) {
    const email = $('#email', form);
    const r = DB.registrar({ nombre: $('#nombre', form).value, email: email.value, password: $('#password', form).value });
    if (!r.ok) {
      const campo = /correo/i.test(r.error) ? email : $('#nombre', form);
      mostrarError(campo, r.error);
      mostrarResumen(form, [{ input: campo, mensaje: r.error }]);
      return;
    }
    const caja = el('div', { class: 'mensaje mensaje-exito', tabindex: '-1' },
      el('h2', { text: 'Tu cuenta fue creada' }),
      el('p', { text: `Ya puedes iniciar sesión con ${r.usuario.email}.` }),
      el('div', { class: 'acciones' }, el('a', { class: 'boton', href: 'login.html', text: 'Ir a iniciar sesión' })));
    form.hidden = true;
    form.after(caja);
    caja.focus();
  }

  /* =====================================================================
     INICIO: categorías desde la base, y contenido según haya sesión o no
     ===================================================================== */
  function iniciarInicio(u) {
    const tiles = $('#tiles-categorias');
    tiles.replaceChildren(...DB.listarCategorias().map((c) =>
      el('li', {}, el('a', { class: 'tile', href: `pages/categoria.html?cat=${encodeURIComponent(c.clave)}` },
        el('span', { class: 'tile-icono' }, svg(ICONO_CATEGORIA[c.icono] || ICONO_CATEGORIA.general)),
        el('span', { class: 'tile-nombre', text: c.nombre }),
        el('span', { class: 'tile-desc', text: c.descripcion })))));
    llenarCategorias($('#inicio-categoria'));

    document.querySelectorAll('[data-solo="visitante"]').forEach((n) => { n.hidden = !!u; });
    document.querySelectorAll('[data-solo="sesion"]').forEach((n) => { n.hidden = !u; });

    let nombre = null;
    try { nombre = sessionStorage.getItem('sc_bienvenida'); sessionStorage.removeItem('sc_bienvenida'); } catch (_) { /* nada */ }
    if (u && nombre) {
      const caja = el('div', { class: 'mensaje mensaje-exito', role: 'status', tabindex: '-1' },
        el('h2', { text: `Hola, ${nombre.split(' ')[0]}` }),
        el('p', { text: 'Iniciaste sesión correctamente.' }));
      $('#zona-bienvenida').append(caja);
      caja.focus();
    }
  }

  /* =====================================================================
     BUSCADOR: filtros con resultados anunciados (región en vivo)
     ===================================================================== */
  function iniciarBuscador() {
    const form = $('#form-buscar');
    const lista = $('#resultados');
    const resumen = $('#resumen');
    const campos = form.elements;
    const params = new URLSearchParams(location.search);
    const categorias = DB.listarCategorias();

    llenarCategorias(campos.categoria);
    $('#enlaces-cat').replaceChildren(...categorias.map((c) =>
      el('li', {}, el('a', { class: 'boton boton-secundario', href: `categoria.html?cat=${encodeURIComponent(c.clave)}`, text: c.nombre }))));

    campos.busqueda.value = params.get('q') || '';
    campos.ubicacion.value = params.get('ubicacion') || '';
    campos.categoria.value = categorias.some((c) => c.clave === params.get('categoria')) ? params.get('categoria') : '';

    function pintar() {
      const cat = campos.categoria.value;
      const hallados = DB.buscarServicios({ categoria: cat, q: campos.busqueda.value, ubicacion: campos.ubicacion.value });
      lista.replaceChildren(...hallados.map(itemServicio));
      resumen.textContent = hallados.length
        ? `${hallados.length} ${plural(hallados.length, 'servicio encontrado', 'servicios encontrados')}.`
        : 'No encontramos servicios con estos datos. Prueba con otra categoría o borra la ubicación.';

      // Mantiene la búsqueda en la dirección para poder compartirla o volver atrás.
      try {
        const nuevos = new URLSearchParams();
        if (campos.busqueda.value.trim()) nuevos.set('q', campos.busqueda.value.trim());
        if (cat) nuevos.set('categoria', cat);
        if (campos.ubicacion.value.trim()) nuevos.set('ubicacion', campos.ubicacion.value.trim());
        history.replaceState(null, '', nuevos.toString() ? `?${nuevos}` : location.pathname);
      } catch (_) { /* en algunos navegadores file:// no permite cambiar la URL */ }
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); pintar(); });
    form.addEventListener('reset', () => setTimeout(pintar, 0));
    pintar();
  }

  /* =====================================================================
     CATEGORÍA: lista los servicios de ?cat=<clave>
     ===================================================================== */
  function iniciarCategoria() {
    const cat = DB.obtenerCategoria(new URLSearchParams(location.search).get('cat'));
    const lista = $('#lista-cat');
    const aviso = $('#aviso-cat');
    if (!cat) {
      $('#titulo-cat').textContent = 'Categoría no encontrada';
      $('#desc-cat').textContent = 'Elige una de estas categorías:';
      $('#migas-actual').textContent = 'Categoría no encontrada';
      lista.replaceChildren(...DB.listarCategorias().map((c) =>
        el('li', { class: 'servicio' }, el('h3', {}, el('a', { href: `categoria.html?cat=${encodeURIComponent(c.clave)}`, text: c.nombre })), el('p', { text: c.descripcion }))));
      return;
    }
    $('#titulo-cat').textContent = `Categoría: ${cat.nombre}`;
    $('#desc-cat').textContent = cat.descripcion;
    $('#migas-actual').textContent = cat.nombre;
    document.title = `${cat.nombre} | ServiConecta`;
    const servicios = DB.buscarServicios({ categoria: cat.clave });
    lista.replaceChildren(...servicios.map(itemServicio));
    if (!servicios.length) { aviso.hidden = false; aviso.textContent = 'Todavía no hay servicios publicados en esta categoría.'; }
  }

  /* =====================================================================
     SERVICIO: detalle de ?id=<slug> + solicitud con confirmación
     ===================================================================== */
  function iniciarServicio() {
    const slug = new URLSearchParams(location.search).get('id');
    const s = slug ? DB.obtenerServicio(slug) : null;
    const u0 = DB.usuarioActual();

    if (!s || (!s.activo && !(u0 && u0.rol === 'admin'))) {
      $('#servicio-cuerpo').hidden = true;
      $('#servicio-no-existe').hidden = false;
      $('#titulo-servicio').textContent = 'Servicio no encontrado';
      $('#migas-cat').closest('li').hidden = true;
      $('#migas-actual').textContent = 'Servicio no encontrado';
      document.title = 'Servicio no encontrado | ServiConecta';
      return;
    }

    document.title = `${s.nombre} | ServiConecta`;
    $('#titulo-servicio').textContent = s.nombre;
    $('#migas-cat').textContent = s.categoria.nombre;
    $('#migas-cat').href = `categoria.html?cat=${encodeURIComponent(s.categoria.clave)}`;
    $('#migas-actual').textContent = s.nombre;
    $('#dato-cat').textContent = s.categoria.nombre;
    $('#dato-ubic').textContent = s.direccion;
    $('#dato-desc').textContent = s.descripcion;
    $('#lista-requisitos').replaceChildren(...s.requisitos.map((r) => el('li', { text: r })));
    $('#nombre-confirmar').textContent = s.nombre;
    if (!s.activo) $('#titulo-servicio').after(el('p', {}, el('span', { class: 'etiqueta etiqueta-pronto', text: 'Oculto al público (solo lo ves como administrador)' })));

    const abrir = $('#btn-solicitar');
    const confirmar = $('#confirmar');
    const exito = $('#exito');
    const aviso = $('#solicitud-aviso');
    const error = $('#solicitud-error');

    function pintarEstado() {
      const u = DB.usuarioActual();
      abrir.hidden = true;
      aviso.hidden = true;
      aviso.replaceChildren();
      const poner = (...nodos) => { aviso.replaceChildren(...nodos); aviso.hidden = false; };

      if (!u) {
        const volver = encodeURIComponent(`servicio.html?id=${s.slug}`);
        poner(el('p', { text: 'Para solicitar este servicio necesitas iniciar sesión.' }),
          el('div', { class: 'acciones' },
            el('a', { class: 'boton', href: `login.html?siguiente=${volver}`, text: 'Iniciar sesión' }),
            el('a', { class: 'boton boton-secundario', href: 'registro.html', text: 'Crear una cuenta' })));
      } else if (u.rol === 'admin') {
        poner(el('p', { text: 'Las cuentas administradoras no envían solicitudes. Gestiona este servicio desde el panel.' }),
          el('div', { class: 'acciones' }, el('a', { class: 'boton', href: 'admin.html', text: 'Ir al panel administrativo' })));
      } else {
        const r = DB.solicitudDe(u.id, s.id);
        if (r && VIGENTES.includes(r.estado)) {
          poner(el('p', {}, 'Ya enviaste una solicitud para este servicio. Estado: ', el('strong', { text: r.estado_texto }), '.'),
            el('div', { class: 'acciones' }, el('a', { class: 'boton', href: 'notificaciones.html', text: 'Ver mis notificaciones' })));
        } else {
          if (r && r.estado === 'rechazada') poner(el('p', { text: 'Tu solicitud anterior no fue aprobada. Puedes volver a solicitarla.' }));
          abrir.hidden = false;
        }
      }
    }
    pintarEstado();

    abrir.addEventListener('click', () => {
      error.hidden = true;
      confirmar.hidden = false;
      abrir.setAttribute('aria-expanded', 'true');
      confirmar.focus();
    });
    $('#btn-cancelar').addEventListener('click', () => {
      confirmar.hidden = true;
      abrir.setAttribute('aria-expanded', 'false');
      abrir.focus();
    });
    $('#btn-confirmar').addEventListener('click', () => {
      const u = DB.usuarioActual();
      confirmar.hidden = true;
      abrir.setAttribute('aria-expanded', 'false');
      if (!u) { pintarNav(); pintarEstado(); aviso.focus(); return; } // la sesión se cerró en otra pestaña
      const r = DB.crearSolicitud(u.id, s.id);
      if (!r.ok) {
        error.textContent = r.error;
        error.hidden = false;
        pintarEstado();
        error.focus();
        return;
      }
      abrir.hidden = true;
      aviso.hidden = true;
      exito.hidden = false;
      exito.focus();
      pintarNav(); // actualiza el contador de notificaciones
    });
  }

  /* =====================================================================
     NOTIFICACIONES y SOLICITUDES de la persona
     ===================================================================== */
  const TIPOS_NOTIF = {
    ok:        { clase: 'notif-ok',       etiqueta: 'Aprobada',        icono: 'ok' },
    revision:  { clase: 'notif-revision', etiqueta: 'En revisión',     icono: 'revision' },
    rechazada: { clase: 'notif-error',    etiqueta: 'No aprobada',     icono: 'rechazada' },
    info:      { clase: 'notif-info',     etiqueta: 'Servicio nuevo',  icono: 'info' }
  };
  const TIPO_DE_ESTADO = { pendiente: 'revision', en_revision: 'revision', aprobada: 'ok', rechazada: 'rechazada' };

  function iniciarNotificaciones(u) {
    const contador = $('#contador');
    const lista = $('#lista-notif');
    const todas = $('#btn-todas');

    function pintar() {
      const notifs = DB.listarNotificaciones(u.id);
      const sinLeer = notifs.filter((n) => !n.leida).length;
      contador.textContent = !notifs.length ? 'Todavía no tienes notificaciones.'
        : sinLeer === 0 ? 'No tienes notificaciones sin leer.'
        : `Tienes ${sinLeer} ${plural(sinLeer, 'notificación sin leer', 'notificaciones sin leer')}.`;
      todas.hidden = sinLeer === 0;

      lista.replaceChildren(...notifs.map((n) => {
        const t = TIPOS_NOTIF[n.tipo] || TIPOS_NOTIF.info;
        const estado = el('p', { class: 'notif-estado' }, svg(ICONO_ESTADO[t.icono]), el('span', { text: t.etiqueta }),
          n.leida ? el('span', { class: 'etiqueta etiqueta-leida', text: 'Leída' }) : el('span', { class: 'etiqueta etiqueta-nueva', text: 'Sin leer' }));
        const cuerpo = el('div', {}, estado, el('p', { class: 'notif-texto', text: n.mensaje }),
          el('p', { class: 'notif-fecha' }, el('time', { datetime: n.creado_en.slice(0, 10), text: fecha(n.creado_en) })));
        const item = el('li', { class: `notif ${t.clase}${n.leida ? ' leida' : ''}` }, cuerpo);
        if (!n.leida) {
          const boton = el('button', { class: 'boton boton-secundario boton-chico', type: 'button' }, 'Marcar como leída',
            el('span', { class: 'solo-lectores', text: `: ${n.mensaje}` }));
          boton.addEventListener('click', () => {
            DB.marcarLeida(n.id, u.id);
            pintar(); pintarNav();
            contador.focus(); // el botón desapareció: el foco pasa al contador, que se anuncia solo
          });
          item.append(boton);
        }
        return item;
      }));
    }

    todas.addEventListener('click', () => { DB.marcarTodasLeidas(u.id); pintar(); pintarNav(); contador.focus(); });
    pintar();

    const solicitudes = DB.listarSolicitudes({ usuarioId: u.id });
    $('#resumen-solicitudes').textContent = solicitudes.length
      ? `Has enviado ${solicitudes.length} ${plural(solicitudes.length, 'solicitud', 'solicitudes')}.`
      : 'Todavía no has enviado solicitudes. Busca un servicio y pulsa «Solicitar este servicio».';
    $('#lista-solicitudes').replaceChildren(...solicitudes.map((r) => {
      const t = TIPOS_NOTIF[TIPO_DE_ESTADO[r.estado]];
      return el('li', { class: `notif ${t.clase}` }, el('div', {},
        el('p', { class: 'notif-estado' }, svg(ICONO_ESTADO[t.icono]), el('span', { text: r.estado_texto })),
        el('p', { class: 'notif-texto' }, r.servicio ? el('a', { href: `servicio.html?id=${encodeURIComponent(r.servicio.slug)}`, text: r.servicio.nombre }) : 'Servicio eliminado'),
        el('p', { class: 'notif-fecha' }, 'Solicitada el ', el('time', { datetime: r.creado_en.slice(0, 10), text: fecha(r.creado_en) }))));
    }));
  }

  /* =====================================================================
     PANEL ADMINISTRATIVO (solo rol "admin")
     ===================================================================== */
  function iniciarAdmin(u) {
    if (u.rol !== 'admin') {
      $('#admin-contenido').replaceChildren(el('div', { class: 'mensaje mensaje-error', role: 'alert' },
        el('h2', { text: 'No tienes permiso para ver esta página' }),
        el('p', { text: 'El panel administrativo es solo para cuentas administradoras.' }),
        el('div', { class: 'acciones' }, el('a', { class: 'boton', href: '../index.html', text: 'Volver al inicio' }))));
      return;
    }

    const aviso = $('#aviso-admin');
    const estado = { panel: 'resumen', editaServicio: null, editaCategoria: null, confirmar: null };
    const PANELES = ['resumen', 'solicitudes', 'servicios', 'categorias', 'usuarios'];

    function decir(texto, tipo = 'exito') {
      aviso.className = `mensaje mensaje-${tipo === 'error' ? 'error' : 'exito'}`;
      aviso.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
      aviso.textContent = texto;
      aviso.hidden = false;
      aviso.focus();
    }
    const callarAviso = () => { aviso.hidden = true; };
    const etiqueta = (texto, clase) => el('span', { class: `etiqueta ${clase}`, text: texto });
    const claseEstado = (e) => (e === 'aprobada' ? 'etiqueta-ok' : e === 'rechazada' ? 'etiqueta-error' : 'etiqueta-aviso');

    /** Botón de dos pasos para acciones que no se pueden deshacer. */
    function botonConfirmable(clave, texto, textoSR, alConfirmar, textoSi = 'Sí, eliminar') {
      if (estado.confirmar !== clave) {
        const b = el('button', { type: 'button', class: 'boton boton-secundario boton-chico' }, texto, el('span', { class: 'solo-lectores', text: `: ${textoSR}` }));
        b.addEventListener('click', () => { estado.confirmar = clave; callarAviso(); pintarPanel(); });
        return [b];
      }
      const si = el('button', { type: 'button', class: 'boton boton-chico', 'data-foco': '' }, textoSi, el('span', { class: 'solo-lectores', text: `: ${textoSR}` }));
      const no = el('button', { type: 'button', class: 'boton boton-secundario boton-chico', text: 'Cancelar' });
      si.addEventListener('click', () => { estado.confirmar = null; alConfirmar(); });
      no.addEventListener('click', () => { estado.confirmar = null; pintarPanel(); });
      return [si, no];
    }

    /* ----- Resumen ----- */
    function pintarResumen() {
      const e = DB.estadisticas();
      const dato = (n, texto) => el('li', {}, el('strong', { text: String(n) }), el('span', { text: texto }));
      const cont = $('#cont-resumen');
      const reiniciar = botonConfirmable('reset', 'Restablecer datos de demostración', 'borra todo y vuelve a los datos iniciales', () => {
        DB.reiniciar();
        location.href = RUTA_INICIO;
      }, 'Sí, restablecer');
      cont.replaceChildren(
        el('ul', { class: 'estadisticas' }, dato(e.usuarios, 'Personas registradas'), dato(e.serviciosActivos, 'Servicios visibles'),
          dato(e.categorias, 'Categorías'), dato(e.solicitudes, 'Solicitudes en total')),
        el('h3', { text: 'Solicitudes por estado' }),
        el('ul', { class: 'estadisticas' }, ...Object.entries(DB.ESTADOS).map(([k, v]) => dato(e.porEstado[k], v))),
        el('h3', { text: 'Solicitudes por servicio' }),
        el('ul', { class: 'lista-admin' }, ...e.porServicio.map((s) => el('li', { class: 'fila-admin' }, el('span', { text: s.nombre }), el('strong', { text: String(s.total) })))),
        el('h3', { text: 'Datos de demostración' }),
        el('p', { text: 'Esto cierra la sesión y deja la base como al principio: categorías, servicios y las dos cuentas de prueba.' }),
        el('div', { class: 'acciones' }, ...reiniciar));
    }

    /* ----- Solicitudes ----- */
    const ACCION_ESTADO = { en_revision: 'Pasar a revisión', aprobada: 'Aprobar', rechazada: 'Rechazar' };
    function pintarSolicitudes() {
      const lista = DB.listarSolicitudes({ estado: $('#filtro-estado').value });
      $('#resumen-solicitudes-admin').textContent = lista.length
        ? `${lista.length} ${plural(lista.length, 'solicitud', 'solicitudes')}.` : 'No hay solicitudes con este filtro.';
      $('#lista-solicitudes-admin').replaceChildren(...lista.map((r) => {
        const nombreServ = r.servicio ? r.servicio.nombre : 'Servicio eliminado';
        const acciones = el('div', { class: 'acciones' });
        DB.TRANSICIONES[r.estado].forEach((nuevo) => {
          const b = el('button', { type: 'button', class: nuevo === 'rechazada' ? 'boton boton-secundario boton-chico' : 'boton boton-chico' },
            ACCION_ESTADO[nuevo], el('span', { class: 'solo-lectores', text: `: solicitud de ${r.usuario.nombre} para ${nombreServ}` }));
          b.addEventListener('click', () => {
            const res = DB.cambiarEstadoSolicitud(r.id, nuevo);
            pintarPanel();
            if (res.ok) decir(`Solicitud de ${r.usuario.nombre}: ${DB.ESTADOS[nuevo].toLowerCase()}. Se le envió una notificación.`);
            else decir(res.error, 'error');
          });
          acciones.append(b);
        });
        if (!acciones.children.length) acciones.append(el('span', { class: 'pista', text: 'Solicitud resuelta.' }));
        return el('li', { class: 'fila-admin' },
          el('div', {}, el('h3', { text: nombreServ }),
            el('p', { class: 'meta' }, etiqueta(r.estado_texto, claseEstado(r.estado)),
              el('span', { text: `${r.usuario.nombre} (${r.usuario.email}) · ${fecha(r.creado_en)}` }))),
          acciones);
      }));
    }

    /* ----- Formularios del panel (validación con el mismo patrón accesible) ----- */
    function validar(reglas) {
      let primero = null;
      reglas.forEach(([id, ok, mensaje]) => {
        const input = document.getElementById(id);
        if (ok(input.value)) { limpiarError(input); return; }
        mostrarError(input, mensaje);
        primero = primero || input;
      });
      if (primero) primero.focus();
      return !primero;
    }
    const largo = (n) => (v) => v.trim().length >= n;

    /* ----- Servicios ----- */
    function abrirFormServicio(s) {
      estado.editaServicio = s ? s.id : null;
      llenarCategorias($('#sv-categoria'), false);
      const cats = DB.listarCategorias();
      if (!cats.length) { decir('Primero crea una categoría.', 'error'); return; }
      ['sv-nombre', 'sv-categoria', 'sv-ubicacion', 'sv-direccion', 'sv-descripcion', 'sv-requisitos'].forEach((id) => limpiarError(document.getElementById(id)));
      $('#sv-nombre').value = s ? s.nombre : '';
      $('#sv-categoria').value = s ? s.categoria.clave : cats[0].clave;
      $('#sv-ubicacion').value = s ? s.ubicacion : '';
      $('#sv-direccion').value = s ? s.direccion : '';
      $('#sv-descripcion').value = s ? s.descripcion : '';
      $('#sv-requisitos').value = s ? s.requisitos.join('\n') : '';
      $('#sv-activo').checked = s ? s.activo : true;
      $('#titulo-form-servicio').textContent = s ? `Editar: ${s.nombre}` : 'Nuevo servicio';
      $('#caja-form-servicio').hidden = false;
      callarAviso();
      $('#titulo-form-servicio').focus();
    }
    function cerrarFormServicio() { $('#caja-form-servicio').hidden = true; estado.editaServicio = null; }

    function pintarServicios() {
      const lista = DB.buscarServicios({ incluirInactivos: true });
      $('#lista-servicios-admin').replaceChildren(...lista.map((s) => {
        const editar = el('button', { type: 'button', class: 'boton boton-secundario boton-chico' }, 'Editar', el('span', { class: 'solo-lectores', text: `: ${s.nombre}` }));
        editar.addEventListener('click', () => abrirFormServicio(s));
        const borrar = botonConfirmable(`sv:${s.id}`, 'Eliminar', s.nombre, () => {
          const r = DB.eliminarServicio(s.id);
          pintarPanel();
          decir(r.ok ? `Servicio «${s.nombre}» eliminado.` : r.error, r.ok ? 'exito' : 'error');
        });
        return el('li', { class: 'fila-admin' },
          el('div', {}, el('h3', {}, el('a', { href: `servicio.html?id=${encodeURIComponent(s.slug)}`, text: s.nombre })),
            el('p', { class: 'meta' }, etiqueta(s.categoria ? s.categoria.nombre : 'Sin categoría', 'etiqueta-cat'),
              etiqueta(s.activo ? 'Visible' : 'Oculto', s.activo ? 'etiqueta-ok' : 'etiqueta-aviso'), el('span', { text: s.direccion }))),
          el('div', { class: 'acciones' }, editar, ...borrar));
      }));
    }

    $('#btn-nuevo-servicio').addEventListener('click', () => abrirFormServicio(null));
    $('#btn-cancelar-servicio').addEventListener('click', () => { cerrarFormServicio(); $('#btn-nuevo-servicio').focus(); });
    $('#form-servicio').addEventListener('submit', (e) => {
      e.preventDefault();
      const ok = validar([
        ['sv-nombre', largo(5), 'El nombre debe tener al menos 5 caracteres.'],
        ['sv-categoria', (v) => !!v, 'Elige una categoría.'],
        ['sv-ubicacion', largo(3), 'Escribe el barrio o la ciudad.'],
        ['sv-direccion', largo(5), 'Escribe la dirección completa.'],
        ['sv-descripcion', largo(15), 'La descripción debe tener al menos 15 caracteres.'],
        ['sv-requisitos', (v) => v.split('\n').some((l) => l.trim()), 'Agrega al menos un requisito.']
      ]);
      if (!ok) return;
      const cat = DB.obtenerCategoria($('#sv-categoria').value);
      const datos = {
        nombre: $('#sv-nombre').value, categoria_id: cat ? cat.id : 0, ubicacion: $('#sv-ubicacion').value,
        direccion: $('#sv-direccion').value, descripcion: $('#sv-descripcion').value,
        requisitos: $('#sv-requisitos').value, activo: $('#sv-activo').checked
      };
      const editando = estado.editaServicio;
      const r = editando ? DB.actualizarServicio(editando, datos) : DB.crearServicio(datos);
      if (!r.ok) { decir(r.error, 'error'); return; }
      cerrarFormServicio();
      pintarPanel();
      decir(editando ? `Servicio «${r.servicio.nombre}» actualizado.` : `Servicio «${r.servicio.nombre}» creado.`);
    });

    /* ----- Categorías ----- */
    function abrirFormCategoria(c) {
      estado.editaCategoria = c ? c.id : null;
      ['ct-nombre', 'ct-descripcion'].forEach((id) => limpiarError(document.getElementById(id)));
      $('#ct-nombre').value = c ? c.nombre : '';
      $('#ct-descripcion').value = c ? c.descripcion : '';
      $('#ct-icono').value = c ? c.icono : 'general';
      $('#titulo-form-categoria').textContent = c ? `Editar: ${c.nombre}` : 'Nueva categoría';
      $('#caja-form-categoria').hidden = false;
      callarAviso();
      $('#titulo-form-categoria').focus();
    }
    function cerrarFormCategoria() { $('#caja-form-categoria').hidden = true; estado.editaCategoria = null; }

    function pintarCategorias() {
      const todos = DB.buscarServicios({ incluirInactivos: true });
      $('#lista-categorias-admin').replaceChildren(...DB.listarCategorias().map((c) => {
        const n = todos.filter((s) => s.categoria && s.categoria.id === c.id).length;
        const editar = el('button', { type: 'button', class: 'boton boton-secundario boton-chico' }, 'Editar', el('span', { class: 'solo-lectores', text: `: ${c.nombre}` }));
        editar.addEventListener('click', () => abrirFormCategoria(c));
        const borrar = botonConfirmable(`ct:${c.id}`, 'Eliminar', c.nombre, () => {
          const r = DB.eliminarCategoria(c.id);
          pintarPanel();
          decir(r.ok ? `Categoría «${c.nombre}» eliminada.` : r.error, r.ok ? 'exito' : 'error');
        });
        return el('li', { class: 'fila-admin' },
          el('div', {}, el('h3', {}, el('a', { href: `categoria.html?cat=${encodeURIComponent(c.clave)}`, text: c.nombre })),
            el('p', { text: c.descripcion }), el('p', { class: 'pista', text: `${n} ${plural(n, 'servicio', 'servicios')}` })),
          el('div', { class: 'acciones' }, editar, ...borrar));
      }));
    }

    $('#btn-nueva-categoria').addEventListener('click', () => abrirFormCategoria(null));
    $('#btn-cancelar-categoria').addEventListener('click', () => { cerrarFormCategoria(); $('#btn-nueva-categoria').focus(); });
    $('#form-categoria').addEventListener('submit', (e) => {
      e.preventDefault();
      const ok = validar([
        ['ct-nombre', largo(3), 'El nombre debe tener al menos 3 letras.'],
        ['ct-descripcion', largo(10), 'Escribe una descripción de al menos 10 caracteres.']
      ]);
      if (!ok) return;
      const datos = { nombre: $('#ct-nombre').value, descripcion: $('#ct-descripcion').value, icono: $('#ct-icono').value };
      const editando = estado.editaCategoria;
      const r = editando ? DB.actualizarCategoria(editando, datos) : DB.crearCategoria(datos);
      if (!r.ok) { decir(r.error, 'error'); return; }
      cerrarFormCategoria();
      pintarPanel();
      decir(editando ? `Categoría «${r.categoria.nombre}» actualizada.` : `Categoría «${r.categoria.nombre}» creada.`);
    });

    /* ----- Usuarios ----- */
    function pintarUsuarios() {
      $('#lista-usuarios-admin').replaceChildren(...DB.listarUsuarios().map((p) => {
        const yo = p.id === u.id;
        const acciones = el('div', { class: 'acciones' });
        if (yo) {
          acciones.append(el('span', { class: 'pista', text: 'Esta es tu cuenta.' }));
        } else {
          const rol = el('button', { type: 'button', class: 'boton boton-secundario boton-chico' },
            p.rol === 'admin' ? 'Quitar administrador' : 'Hacer administrador', el('span', { class: 'solo-lectores', text: `: ${p.nombre}` }));
          rol.addEventListener('click', () => {
            const r = DB.cambiarRol(p.id, p.rol === 'admin' ? 'usuario' : 'admin', u.id);
            pintarPanel();
            decir(r.ok ? `${p.nombre} ahora es ${r.usuario.rol === 'admin' ? 'administrador' : 'usuario'}.` : r.error, r.ok ? 'exito' : 'error');
          });
          const act = el('button', { type: 'button', class: 'boton boton-secundario boton-chico' },
            p.activo ? 'Desactivar cuenta' : 'Activar cuenta', el('span', { class: 'solo-lectores', text: `: ${p.nombre}` }));
          act.addEventListener('click', () => {
            const r = DB.cambiarActivo(p.id, !p.activo, u.id);
            pintarPanel();
            decir(r.ok ? `La cuenta de ${p.nombre} quedó ${r.usuario.activo ? 'activa' : 'desactivada'}.` : r.error, r.ok ? 'exito' : 'error');
          });
          acciones.append(rol, act);
        }
        return el('li', { class: 'fila-admin' },
          el('div', {}, el('h3', { text: yo ? `${p.nombre} (tú)` : p.nombre }),
            el('p', { class: 'meta' }, etiqueta(p.rol === 'admin' ? 'Administrador' : 'Usuario', 'etiqueta-cat'),
              etiqueta(p.activo ? 'Activa' : 'Desactivada', p.activo ? 'etiqueta-ok' : 'etiqueta-error'),
              el('span', { text: `${p.email} · desde ${fecha(p.creado_en)}` }))),
          acciones);
      }));
    }

    /* ----- Navegación entre paneles ----- */
    const PINTORES = { resumen: pintarResumen, solicitudes: pintarSolicitudes, servicios: pintarServicios, categorias: pintarCategorias, usuarios: pintarUsuarios };
    function pintarPanel() {
      PANELES.forEach((p) => { $(`#panel-${p}`).hidden = p !== estado.panel; });
      document.querySelectorAll('#pestanas button').forEach((b) => {
        if (b.dataset.panel === estado.panel) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
      PINTORES[estado.panel]();
      $('[data-foco]')?.focus();
    }
    function irAPanel(nombre, enfocar) {
      if (!PANELES.includes(nombre)) nombre = 'resumen';
      estado.panel = nombre;
      estado.confirmar = null;
      callarAviso();
      pintarPanel();
      try { history.replaceState(null, '', `#${nombre}`); } catch (_) { /* file:// */ }
      if (enfocar) $(`#panel-${nombre} h2`).focus();
    }
    document.querySelectorAll('#pestanas button').forEach((b) => b.addEventListener('click', () => irAPanel(b.dataset.panel, true)));
    $('#filtro-estado').addEventListener('change', pintarPanel);

    irAPanel(location.hash.slice(1), false);
  }

  /* ---------- Arranque ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    const u = DB.usuarioActual();

    // Quien ya inició sesión no necesita ver login ni registro: va directo al inicio.
    if ((pagina === 'login' || pagina === 'registro') && u) { location.replace(RUTA_INICIO); return; }
    // Páginas que exigen sesión.
    if (pagina === 'notificaciones' && !u) { irALogin('notificaciones.html'); return; }
    if (pagina === 'admin' && !u) { irALogin('admin.html'); return; }

    pintarNav();
    if (!DB.persistente) {
      $('main').prepend(el('div', { class: 'mensaje mensaje-info', role: 'status' },
        el('p', { text: 'Tu navegador no permite guardar datos. Lo que hagas se perderá al cerrar esta pestaña.' })));
    }

    document.querySelectorAll('form[data-formulario]').forEach(iniciarFormulario);
    if (pagina === 'inicio') iniciarInicio(u);
    if (pagina === 'buscador') iniciarBuscador();
    if (pagina === 'categoria') iniciarCategoria();
    if (pagina === 'servicio') iniciarServicio();
    if (pagina === 'notificaciones') iniciarNotificaciones(u);
    if (pagina === 'admin') iniciarAdmin(u);
  });
})();
