import { supabase } from '../auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

export async function renderAdminPanel(container, perfilAdmin, onLogout) {
  // Estado de navegación y filtros
  let tabActiva = 'inicio'; // 'inicio' | 'alumnos' | 'profesionales'
  let busquedaAlumnos = '';
  let filtroSede = '';
  let filtroSemaforo = ''; // '' | 'verde' | 'amarillo' | 'rojo'
  let pagAlumnos = 1;
  const POR_PAG_ALUMNOS = 10;

  let busquedaProfes = '';
  let pagProfes = 1;
  const POR_PAG_PROFES = 10;

  let feedbackTimer = null;

  // Caché en memoria para filtrar y paginar al instante
  let cacheSedes = [];
  let cachePerfiles = [];
  let cacheConfigs = {}; // { alumno_id: configRow }
  let cacheVinculos = [];
  let cacheUltimaActividad = {}; // { alumno_id: timestampMs }

  function calcularSemaforo(alumnoId) {
    const ultimaMs = cacheUltimaActividad[alumnoId];
    if (!ultimaMs) {
      return { estado: 'rojo', emoji: '🔴', texto: 'Sin actividad', dias: null };
    }
    const dias = Math.max(0, Math.floor((Date.now() - ultimaMs) / (1000 * 60 * 60 * 24)));
    const texto = dias === 0 ? 'Hoy' : (dias === 1 ? 'Hace 1d' : `Hace ${dias}d`);

    if (dias <= 7) return { estado: 'verde', emoji: '🟢', texto, dias };
    if (dias <= 14) return { estado: 'amarillo', emoji: '🟡', texto, dias };
    return { estado: 'rojo', emoji: '🔴', texto, dias };
  }

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">entrena.deb v2 — Panel Admin</h2>
        <small>Sesión: ${esc(perfilAdmin.nombre)} (${esc(perfilAdmin.email)})</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <!-- NAVEGACIÓN PRINCIPAL -->
    <div class="row" style="margin-bottom:14px; gap:8px;">
      <button type="button" id="nav-inicio">Inicio</button>
      <button type="button" id="nav-alumnos" class="secondary">Alumnos (0)</button>
      <button type="button" id="nav-profes" class="secondary">Profesionales (0)</button>
    </div>

    <div id="admin-feedback"></div>

    <!-- FORMULARIO RÁPIDO DE EDICIÓN DE USUARIO (SE MUESTRA AL TOCAR "EDITAR") -->
    <div id="box-editar-usuario" class="card" style="display:none; border:1px solid #38bdf8;">
      <h3 style="margin-top:0;">Editar Usuario</h3>
      <form id="form-editar-usuario" class="row">
        <input id="edit-user-id" type="hidden" />
        <input id="edit-user-nombre" type="text" placeholder="Nombre completo" required />
        <select id="edit-user-rol">
          <option value="alumno">Alumno</option>
          <option value="instructor">Instructor</option>
          <option value="nutricionista">Nutricionista</option>
          <option value="admin">Admin</option>
        </select>
        <select id="edit-user-sede">
          <option value="">-- Sede (si es alumno) --</option>
        </select>
        <button type="submit">Guardar cambios</button>
        <button type="button" id="btn-cancelar-edit-user" class="secondary">Cancelar</button>
      </form>
    </div>

    <!-- ==================== VISTA 1: INICIO ==================== -->
    <div id="vista-inicio">
      <div class="card">
        <h3 style="margin-top:0;">Semáforo de Retención (Alumnos Activos)</h3>
        <div id="resumen-semaforo" class="row" style="gap:10px; flex-wrap:wrap;">Calculando retención...</div>
      </div>

      <div class="card">
        <h3>Crear Nuevo Usuario</h3>
        <form id="form-nuevo-usuario" class="row">
          <input id="nuevo-nombre" type="text" placeholder="Nombre completo" required />
          <input id="nuevo-email" type="email" placeholder="Correo electrónico" required />
          <input id="nuevo-pass" type="password" placeholder="Contraseña (mín. 8 caracteres)" minlength="8" required />
          <button type="button" id="btn-toggle-pass" class="secondary">Mostrar</button>
          <select id="nuevo-rol">
            <option value="alumno">Alumno</option>
            <option value="instructor">Instructor</option>
            <option value="nutricionista">Nutricionista</option>
            <option value="admin">Admin</option>
          </select>
          <select id="nuevo-sede">
            <option value="">-- Sede (si es alumno) --</option>
          </select>
          <button type="submit" id="btn-crear-usuario">+ Crear usuario</button>
        </form>
      </div>

      <div class="card">
        <h3>Últimos 5 Usuarios Agregados</h3>
        <div id="lista-ultimos">Cargando...</div>
      </div>

      <div class="card">
        <h3>Sedes</h3>
        <form id="form-sede" class="row">
          <input id="sede-edit-id" type="hidden" />
          <input id="sede-nombre" type="text" placeholder="Nombre de la sede" required />
          <input id="sede-dir" type="text" placeholder="Dirección o zona" />
          <button type="submit" id="btn-guardar-sede">+ Agregar sede</button>
          <button type="button" id="btn-cancelar-sede" class="secondary" style="display:none;">Cancelar</button>
        </form>
        <div id="lista-sedes">Cargando sedes...</div>
      </div>
    </div>

    <!-- ==================== VISTA 2: ALUMNOS ==================== -->
    <div id="vista-alumnos" style="display:none;">
      <div class="card">
        <h3>Gestión de Alumnos y Módulos</h3>
        <div class="row" style="margin-bottom:12px; gap:8px; flex-wrap:wrap;">
          <input id="buscar-alumno" type="text" placeholder="Buscar alumno por nombre o correo..." style="flex:1; min-width:220px;" />
          <select id="filtro-sede-alumno">
            <option value="">Todas las sedes</option>
          </select>
          <select id="filtro-semaforo-alumno">
            <option value="">Todos los semáforos</option>
            <option value="verde">🟢 Activos (0-7d)</option>
            <option value="amarillo">🟡 Atención (8-14d)</option>
            <option value="rojo">🔴 Riesgo (+14d / sin reg.)</option>
          </select>
        </div>
        <div id="lista-alumnos">Cargando alumnos...</div>
        <div id="paginacion-alumnos" class="row" style="justify-content:space-between; margin-top:12px;"></div>
      </div>
    </div>

    <!-- ==================== VISTA 3: PROFESIONALES ==================== -->
    <div id="vista-profesionales" style="display:none;">
      <div class="card">
        <h3>Profesionales (Instructores / Nutricionistas / Admins)</h3>
        <div class="row" style="margin-bottom:12px;">
          <input id="buscar-profe" type="text" placeholder="Buscar profesional por nombre o correo..." style="flex:1; min-width:220px;" />
        </div>
        <div id="lista-profes">Cargando profesionales...</div>
        <div id="paginacion-profes" class="row" style="justify-content:space-between; margin-top:12px;"></div>
      </div>

      <div class="card">
        <h3>Asignar Profesional a Alumno</h3>
        <form id="form-vinculo" class="row">
          <select id="vinc-profe" required><option value="">Seleccionar profesional...</option></select>
          <select id="vinc-alumno" required><option value="">Seleccionar alumno...</option></select>
          <select id="vinc-rol">
            <option value="instructor">Instructor</option>
            <option value="nutricionista">Nutricionista</option>
          </select>
          <button type="submit">Vincular</button>
        </form>
        <div id="lista-vinculos" style="margin-top:12px;">Cargando vínculos...</div>
      </div>
    </div>
  `;

  document.getElementById('btn-salir').onclick = onLogout;

  document.getElementById('btn-toggle-pass').onclick = () => {
    const inputPass = document.getElementById('nuevo-pass');
    const btnPass = document.getElementById('btn-toggle-pass');
    const oculta = inputPass.type === 'password';
    inputPass.type = oculta ? 'text' : 'password';
    btnPass.textContent = oculta ? 'Ocultar' : 'Mostrar';
  };

  document.getElementById('vinc-profe').onchange = (e) => {
    const profe = cachePerfiles.find(p => p.id === e.target.value);
    const selectRol = document.getElementById('vinc-rol');
    if (profe && (profe.rol === 'instructor' || profe.rol === 'nutricionista')) {
      selectRol.value = profe.rol;
      selectRol.disabled = true;
    } else {
      selectRol.disabled = false;
    }
  };

  const feedback = (texto, esError = false) => {
    const box = document.getElementById('admin-feedback');
    if (feedbackTimer) clearTimeout(feedbackTimer);
    box.innerHTML = `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    feedbackTimer = setTimeout(() => {
      box.innerHTML = '';
    }, 6000);
  };

  function cambiarTab(nuevaTab) {
    tabActiva = nuevaTab;
    document.getElementById('vista-inicio').style.display = tabActiva === 'inicio' ? 'block' : 'none';
    document.getElementById('vista-alumnos').style.display = tabActiva === 'alumnos' ? 'block' : 'none';
    document.getElementById('vista-profesionales').style.display = tabActiva === 'profesionales' ? 'block' : 'none';

    document.getElementById('nav-inicio').classList.toggle('secondary', tabActiva !== 'inicio');
    document.getElementById('nav-alumnos').classList.toggle('secondary', tabActiva !== 'alumnos');
    document.getElementById('nav-profes').classList.toggle('secondary', tabActiva !== 'profesionales');
  }

  document.getElementById('nav-inicio').onclick = () => cambiarTab('inicio');
  document.getElementById('nav-alumnos').onclick = () => cambiarTab('alumnos');
  document.getElementById('nav-profes').onclick = () => cambiarTab('profesionales');

  function abrirEditorUsuario(perfil) {
    const cfg = cacheConfigs[perfil.id];
    const sedeActualId = cfg?.sede_id || '';

    document.getElementById('edit-user-id').value = perfil.id;
    document.getElementById('edit-user-nombre').value = perfil.nombre || '';

    const selectRol = document.getElementById('edit-user-rol');
    selectRol.value = perfil.rol || 'alumno';
    selectRol.disabled = perfil.id === perfilAdmin.id;

    const sedesActivas = cacheSedes.filter(s => s.activo);
    const sedeActual = sedeActualId ? cacheSedes.find(s => s.id === sedeActualId) : null;
    const incluirInactiva = sedeActual && !sedeActual.activo;

    const selectSede = document.getElementById('edit-user-sede');
    selectSede.innerHTML =
      '<option value="">-- Sede (si es alumno) --</option>' +
      (incluirInactiva
        ? `<option value="${esc(sedeActual.id)}">${esc(sedeActual.nombre)} (Inactiva)</option>`
        : '') +
      sedesActivas.map(s => `<option value="${esc(s.id)}">${esc(s.nombre)}</option>`).join('');
    selectSede.value = sedeActualId;

    const box = document.getElementById('box-editar-usuario');
    box.style.display = 'block';
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  document.getElementById('btn-cancelar-edit-user').onclick = () => {
    document.getElementById('box-editar-usuario').style.display = 'none';
    document.getElementById('form-editar-usuario').reset();
    document.getElementById('edit-user-rol').disabled = false;
  };

  const resetFormSede = () => {
    document.getElementById('form-sede').reset();
    document.getElementById('sede-edit-id').value = '';
    document.getElementById('btn-guardar-sede').textContent = '+ Agregar sede';
    document.getElementById('btn-cancelar-sede').style.display = 'none';
  };
  document.getElementById('btn-cancelar-sede').onclick = resetFormSede;

  // Render: Resumen de semáforos en Inicio
  function renderResumenSemaforo() {
    const activos = cachePerfiles.filter(p => p.rol === 'alumno' && p.activo);
    let verde = 0;
    let amarillo = 0;
    let rojo = 0;

    activos.forEach(a => {
      const sem = calcularSemaforo(a.id);
      if (sem.estado === 'verde') verde++;
      else if (sem.estado === 'amarillo') amarillo++;
      else rojo++;
    });

    const box = document.getElementById('resumen-semaforo');
    box.innerHTML = `
      <button type="button" class="secondary" data-ir-sem="verde">🟢 Activos (0-7d): <strong>${verde}</strong></button>
      <button type="button" class="secondary" data-ir-sem="amarillo">🟡 Atención (8-14d): <strong>${amarillo}</strong></button>
      <button type="button" class="secondary" data-ir-sem="rojo">🔴 Riesgo (+14d): <strong>${rojo}</strong></button>
    `;

    box.querySelectorAll('[data-ir-sem]').forEach(btn => {
      btn.onclick = () => {
        filtroSemaforo = btn.dataset.irSem;
        document.getElementById('filtro-semaforo-alumno').value = filtroSemaforo;
        pagAlumnos = 1;
        cambiarTab('alumnos');
        renderAlumnos();
      };
    });
  }

  // Render: Últimos 5 usuarios
  function renderUltimos() {
    const ultimos = cachePerfiles.slice(0, 5);
    document.getElementById('lista-ultimos').innerHTML = ultimos.length
      ? `
        <table>
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th></tr></thead>
          <tbody>
            ${ultimos.map(p => `
              <tr style="${p.activo ? '' : 'opacity:0.55;'}">
                <td>${esc(p.nombre)}</td>
                <td>${esc(p.email)}</td>
                <td><span class="badge">${esc(p.rol)}</span></td>
                <td><span class="badge">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `
      : '<p style="opacity:0.7;">Todavía no hay usuarios registrados.</p>';
  }

  // Render: Alumnos (con búsqueda, filtro de sede, semáforo, paginación y switches integrados)
  function renderAlumnos() {
    const q = busquedaAlumnos.toLowerCase();
    const filtrados = cachePerfiles.filter(p => {
      if (p.rol !== 'alumno') return false;
      const coincideTexto = !q || (p.nombre || '').toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q);
      const sedeId = cacheConfigs[p.id]?.sede_id || '';
      const coincideSede = !filtroSede || sedeId === filtroSede;
      const sem = calcularSemaforo(p.id);
      const coincideSem = !filtroSemaforo || sem.estado === filtroSemaforo;
      return coincideTexto && coincideSede && coincideSem;
    });

    const totalPags = Math.max(1, Math.ceil(filtrados.length / POR_PAG_ALUMNOS));
    if (pagAlumnos > totalPags) pagAlumnos = totalPags;
    const inicio = (pagAlumnos - 1) * POR_PAG_ALUMNOS;
    const pagina = filtrados.slice(inicio, inicio + POR_PAG_ALUMNOS);

    const switchesEditable = [
      'switch_fuerza',
      'switch_hibrido',
      'switch_mediciones',
      'switch_nutricion',
      'switch_actividad_extra',
      'switch_gamificacion'
    ];

    document.getElementById('lista-alumnos').innerHTML = pagina.length
      ? `
        <div style="overflow-x:auto;">
          <table>
            <thead>
              <tr>
                <th>Alumno</th><th>Sede</th><th>Retención</th><th>Estado</th>
                <th>Fuerza</th><th>Híbrido</th><th>Medic.</th><th>Nutri.</th><th>Act. Extra</th><th>Gamif.</th><th>Salud</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${pagina.map(p => {
                const c = cacheConfigs[p.id] || {};
                const sem = calcularSemaforo(p.id);
                return `
                  <tr style="${p.activo ? '' : 'opacity:0.55;'}">
                    <td>
                      <strong>${esc(p.nombre)}</strong><br/>
                      <small style="opacity:0.75;">${esc(p.email)}</small>
                    </td>
                    <td>${esc(c.sede?.nombre || '-')}</td>
                    <td><span class="badge">${sem.emoji} ${esc(sem.texto)}</span></td>
                    <td><span class="badge">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
                    ${switchesEditable.map(sw => `
                      <td style="text-align:center;">
                        <input type="checkbox" data-alumno="${esc(p.id)}" data-switch="${esc(sw)}" ${c[sw] ? 'checked' : ''} />
                      </td>
                    `).join('')}
                    <td><span class="badge">${c.consentimiento_salud ? 'Sí' : 'No'}</span></td>
                    <td class="row" style="gap:6px;">
                      <button type="button" class="secondary" data-edit-user="${esc(p.id)}">Editar</button>
                      <button type="button" class="secondary" data-toggle-user="${esc(p.id)}" data-activo="${p.activo ? 'true' : 'false'}">
                        ${p.activo ? 'Desactivar' : 'Activar'}
                      </button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `
      : '<p style="opacity:0.7;">No se encontraron alumnos con ese filtro.</p>';

    document.getElementById('paginacion-alumnos').innerHTML = `
      <small>Mostrando ${pagina.length} de ${filtrados.length} alumnos (Página ${pagAlumnos} de ${totalPags})</small>
      <div class="row" style="gap:6px;">
        <button type="button" id="al-prev" class="secondary" ${pagAlumnos <= 1 ? 'disabled' : ''}>← Anterior</button>
        <button type="button" id="al-next" class="secondary" ${pagAlumnos >= totalPags ? 'disabled' : ''}>Siguiente →</button>
      </div>
    `;

    document.getElementById('al-prev').onclick = () => { pagAlumnos--; renderAlumnos(); };
    document.getElementById('al-next').onclick = () => { pagAlumnos++; renderAlumnos(); };

    document.querySelectorAll('#lista-alumnos [data-switch]').forEach(chk => {
      chk.onchange = async () => {
        const alumno_id = chk.dataset.alumno;
        const campo = chk.dataset.switch;
        const nuevoValor = chk.checked;

        const { data, error } = await supabase
          .from('alumnos_config')
          .upsert({ alumno_id, [campo]: nuevoValor }, { onConflict: 'alumno_id' })
          .select();

        if (error || !data || data.length === 0) {
          chk.checked = !nuevoValor;
          return feedback(error ? error.message : 'No se pudo actualizar el módulo.', true);
        }

        if (!cacheConfigs[alumno_id]) cacheConfigs[alumno_id] = { alumno_id };
        cacheConfigs[alumno_id][campo] = nuevoValor;
        feedback(`Módulo ${campo.replace('switch_', '')} actualizado.`);
      };
    });

    engancharBotonesUsuario('#lista-alumnos');
  }

  // Render: Profesionales
  function renderProfesionales() {
    const q = busquedaProfes.toLowerCase();
    const filtrados = cachePerfiles.filter(p => {
      if (p.rol === 'alumno') return false;
      return !q || (p.nombre || '').toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q);
    });

    const totalPags = Math.max(1, Math.ceil(filtrados.length / POR_PAG_PROFES));
    if (pagProfes > totalPags) pagProfes = totalPags;
    const inicio = (pagProfes - 1) * POR_PAG_PROFES;
    const pagina = filtrados.slice(inicio, inicio + POR_PAG_PROFES);

    document.getElementById('lista-profes').innerHTML = pagina.length
      ? `
        <table>
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Acciones</th></tr></thead>
          <tbody>
            ${pagina.map(p => `
              <tr style="${p.activo ? '' : 'opacity:0.55;'}">
                <td>${esc(p.nombre)}</td>
                <td>${esc(p.email)}</td>
                <td><span class="badge">${esc(p.rol)}</span></td>
                <td><span class="badge">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
                <td class="row" style="gap:6px;">
                  <button type="button" class="secondary" data-edit-user="${esc(p.id)}">Editar</button>
                  ${p.id === perfilAdmin.id
                    ? '<small style="color:#94a3b8;">Tu cuenta</small>'
                    : `<button type="button" class="secondary" data-toggle-user="${esc(p.id)}" data-activo="${p.activo ? 'true' : 'false'}">
                        ${p.activo ? 'Desactivar' : 'Activar'}
                      </button>`
                  }
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `
      : '<p style="opacity:0.7;">No se encontraron profesionales.</p>';

    document.getElementById('paginacion-profes').innerHTML = `
      <small>Mostrando ${pagina.length} de ${filtrados.length} profesionales (Página ${pagProfes} de ${totalPags})</small>
      <div class="row" style="gap:6px;">
        <button type="button" id="pr-prev" class="secondary" ${pagProfes <= 1 ? 'disabled' : ''}>← Anterior</button>
        <button type="button" id="pr-next" class="secondary" ${pagProfes >= totalPags ? 'disabled' : ''}>Siguiente →</button>
      </div>
    `;

    document.getElementById('pr-prev').onclick = () => { pagProfes--; renderProfesionales(); };
    document.getElementById('pr-next').onclick = () => { pagProfes++; renderProfesionales(); };

    engancharBotonesUsuario('#lista-profes');
  }

  function engancharBotonesUsuario(selectorContenedor) {
    document.querySelectorAll(`${selectorContenedor} [data-edit-user]`).forEach(btn => {
      btn.onclick = () => {
        const perfil = cachePerfiles.find(x => x.id === btn.dataset.editUser);
        if (perfil) abrirEditorUsuario(perfil);
      };
    });

    document.querySelectorAll(`${selectorContenedor} [data-toggle-user]`).forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.toggleUser;
        const nuevoEstado = btn.dataset.activo !== 'true';
        if (!nuevoEstado && !confirm('¿Seguro que querés desactivar este usuario?')) return;

        const { error } = await supabase.from('perfiles').update({ activo: nuevoEstado }).eq('id', id);
        if (error) return feedback(error.message, true);
        feedback(`Usuario ${nuevoEstado ? 'activado' : 'desactivado'}.`);
        cargarTodo();
      };
    });
  }

  // Listeners de buscadores y filtros
  document.getElementById('buscar-alumno').oninput = (e) => {
    busquedaAlumnos = e.target.value.trim();
    pagAlumnos = 1;
    renderAlumnos();
  };
  document.getElementById('filtro-sede-alumno').onchange = (e) => {
    filtroSede = e.target.value;
    pagAlumnos = 1;
    renderAlumnos();
  };
  document.getElementById('filtro-semaforo-alumno').onchange = (e) => {
    filtroSemaforo = e.target.value;
    pagAlumnos = 1;
    renderAlumnos();
  };
  document.getElementById('buscar-profe').oninput = (e) => {
    busquedaProfes = e.target.value.trim();
    pagProfes = 1;
    renderProfesionales();
  };

  // Carga general desde Supabase en paralelo
  async function cargarTodo() {
    const [resSedes, resPerfiles, resConfigs, resVinculos, resSes, resFue, resHib] = await Promise.all([
      supabase.from('sedes').select('*').order('nombre'),
      supabase.from('perfiles').select('*').order('creado_en', { ascending: false }),
      supabase.from('alumnos_config').select('*, sede:sede_id(nombre)'),
      supabase
        .from('profesionales_alumnos')
        .select('id, rol_profesional, activo, profesional:profesional_id(nombre), alumno:alumno_id(nombre)')
        .order('asignado_en', { ascending: false }),
      supabase.from('registro_sesiones').select('alumno_id, creado_en').order('creado_en', { ascending: false }).limit(1000),
      supabase.from('registro_fuerza').select('alumno_id, creado_en').order('creado_en', { ascending: false }).limit(1000),
      supabase.from('registro_hibrido').select('alumno_id, creado_en').order('creado_en', { ascending: false }).limit(1000)
    ]);

    const primerError = resSedes.error || resPerfiles.error || resConfigs.error || resVinculos.error;
    if (primerError) {
      feedback(`Error al cargar datos: ${primerError.message}`, true);
    }

    // Calcular última actividad por alumno (para semáforos)
    cacheUltimaActividad = {};
    const registrarActividad = (lista) => {
      (lista || []).forEach(item => {
        if (!item?.alumno_id || !item?.creado_en) return;
        const ts = new Date(item.creado_en).getTime();
        if (!Number.isNaN(ts) && (!cacheUltimaActividad[item.alumno_id] || ts > cacheUltimaActividad[item.alumno_id])) {
          cacheUltimaActividad[item.alumno_id] = ts;
        }
      });
    };
    registrarActividad(resSes.data);
    registrarActividad(resFue.data);
    registrarActividad(resHib.data);

    // 1. Sedes
    if (resSedes.error) {
      document.getElementById('lista-sedes').innerHTML = '<p class="err">No se pudieron cargar los datos.</p>';
    } else {
      cacheSedes = resSedes.data || [];

      const opcionesSedesActivas = '<option value="">-- Sede (si es alumno) --</option>' +
        cacheSedes.filter(s => s.activo).map(s => `<option value="${esc(s.id)}">${esc(s.nombre)}</option>`).join('');

      document.getElementById('nuevo-sede').innerHTML = opcionesSedesActivas;
      document.getElementById('edit-user-sede').innerHTML = opcionesSedesActivas;
      document.getElementById('filtro-sede-alumno').innerHTML =
        '<option value="">Todas las sedes</option>' +
        cacheSedes.map(s => `<option value="${esc(s.id)}" ${filtroSede === s.id ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('');

      document.getElementById('lista-sedes').innerHTML = `
        <table>
          <thead><tr><th>Sede</th><th>Zona / Dirección</th><th>Estado</th><th>Acciones</th></tr></thead>
          <tbody>
            ${cacheSedes.map(s => `
              <tr>
                <td>${esc(s.nombre)}</td>
                <td>${esc(s.direccion || '-')}</td>
                <td><span class="badge">${s.activo ? 'Activa' : 'Inactiva'}</span></td>
                <td class="row" style="gap:6px;">
                  <button type="button" class="secondary" data-edit-sede="${esc(s.id)}">Editar</button>
                  <button type="button" class="secondary" data-toggle-sede="${esc(s.id)}" data-activo="${s.activo ? 'true' : 'false'}">
                    ${s.activo ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;

      document.querySelectorAll('[data-edit-sede]').forEach(btn => {
        btn.onclick = () => {
          const sede = cacheSedes.find(s => s.id === btn.dataset.editSede);
          if (!sede) return;
          document.getElementById('sede-edit-id').value = sede.id;
          document.getElementById('sede-nombre').value = sede.nombre || '';
          document.getElementById('sede-dir').value = sede.direccion || '';
          document.getElementById('btn-guardar-sede').textContent = 'Guardar sede';
          document.getElementById('btn-cancelar-sede').style.display = 'inline-block';
          document.getElementById('sede-nombre').focus();
        };
      });

      document.querySelectorAll('[data-toggle-sede]').forEach(btn => {
        btn.onclick = async () => {
          const id = btn.dataset.toggleSede;
          const nuevoEstado = btn.dataset.activo !== 'true';
          if (!nuevoEstado && !confirm('¿Seguro que querés desactivar esta sede?')) return;

          const { error } = await supabase.from('sedes').update({ activo: nuevoEstado }).eq('id', id);
          if (error) return feedback(error.message, true);
          feedback('Estado de sede actualizado.');
          cargarTodo();
        };
      });
    }

    // 2. Perfiles y Configs de alumnos
    if (resPerfiles.error || resConfigs.error) {
      document.getElementById('lista-ultimos').innerHTML = '<p class="err">No se pudieron cargar los datos.</p>';
      document.getElementById('lista-alumnos').innerHTML = '<p class="err">No se pudieron cargar los datos.</p>';
      document.getElementById('lista-profes').innerHTML = '<p class="err">No se pudieron cargar los datos.</p>';
    } else {
      cachePerfiles = resPerfiles.data || [];
      cacheConfigs = {};
      (resConfigs.data || []).forEach(c => { cacheConfigs[c.alumno_id] = c; });

      const totalAlumnos = cachePerfiles.filter(p => p.rol === 'alumno').length;
      const totalProfes = cachePerfiles.filter(p => p.rol !== 'alumno').length;
      document.getElementById('nav-alumnos').textContent = `Alumnos (${totalAlumnos})`;
      document.getElementById('nav-profes').textContent = `Profesionales (${totalProfes})`;

      const profesActivos = cachePerfiles.filter(p => p.activo && (p.rol === 'instructor' || p.rol === 'nutricionista'));
      const alumnosActivos = cachePerfiles.filter(p => p.activo && p.rol === 'alumno');

      document.getElementById('vinc-profe').innerHTML =
        '<option value="">Seleccionar profesional...</option>' +
        profesActivos.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)} (${esc(p.rol)})</option>`).join('');

      document.getElementById('vinc-alumno').innerHTML =
        '<option value="">Seleccionar alumno...</option>' +
        alumnosActivos.map(a => `<option value="${esc(a.id)}">${esc(a.nombre)}</option>`).join('');

      document.getElementById('vinc-rol').disabled = false;

      renderResumenSemaforo();
      renderUltimos();
      renderAlumnos();
      renderProfesionales();
    }

    // 3. Vínculos
    if (resVinculos.error) {
      document.getElementById('lista-vinculos').innerHTML = '<p class="err">No se pudieron cargar los datos.</p>';
    } else {
      cacheVinculos = resVinculos.data || [];
      document.getElementById('lista-vinculos').innerHTML = cacheVinculos.length
        ? `
          <table>
            <thead><tr><th>Profesional</th><th>Rol</th><th>Alumno</th><th>Estado</th><th>Acción</th></tr></thead>
            <tbody>
              ${cacheVinculos.map(v => `
                <tr style="${v.activo ? '' : 'opacity:0.55;'}">
                  <td>${esc(v.profesional?.nombre || '-')}</td>
                  <td><span class="badge">${esc(v.rol_profesional)}</span></td>
                  <td>${esc(v.alumno?.nombre || '-')}</td>
                  <td><span class="badge">${v.activo ? 'Activo' : 'Inactivo'}</span></td>
                  <td>
                    <button type="button" class="secondary" data-toggle-vinc="${esc(v.id)}" data-activo="${v.activo ? 'true' : 'false'}">
                      ${v.activo ? 'Desvincular' : 'Reactivar'}
                    </button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `
        : '<p style="opacity:0.7;">Todavía no hay vínculos asignados.</p>';

      document.querySelectorAll('[data-toggle-vinc]').forEach(btn => {
        btn.onclick = async () => {
          const id = btn.dataset.toggleVinc;
          const nuevoEstado = btn.dataset.activo !== 'true';
          if (!nuevoEstado && !confirm('¿Seguro que querés desvincular a este profesional del alumno?')) return;

          const { error } = await supabase.from('profesionales_alumnos').update({ activo: nuevoEstado }).eq('id', id);
          if (error) return feedback(error.message, true);
          feedback(`Vínculo ${nuevoEstado ? 'reactivado' : 'desvinculado'}.`);
          cargarTodo();
        };
      });
    }
  }

  // Alta / Edición de sede
  document.getElementById('form-sede').onsubmit = async (e) => {
    e.preventDefault();
    const editId = document.getElementById('sede-edit-id').value;
    const nombre = document.getElementById('sede-nombre').value.trim();
    const direccion = document.getElementById('sede-dir').value.trim();

    if (editId) {
      const { error } = await supabase.from('sedes').update({ nombre, direccion }).eq('id', editId);
      if (error) return feedback(error.message, true);
      resetFormSede();
      feedback('Sede actualizada.');
    } else {
      const { error } = await supabase.from('sedes').insert({ nombre, direccion });
      if (error) return feedback(error.message, true);
      e.target.reset();
      feedback('Sede agregada.');
    }
    cargarTodo();
  };

  // Crear nuevo usuario vía Edge Function
  document.getElementById('form-nuevo-usuario').onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-crear-usuario');
    btn.disabled = true;
    btn.textContent = 'Creando...';

    const payload = {
      nombre: document.getElementById('nuevo-nombre').value.trim(),
      email: document.getElementById('nuevo-email').value.trim(),
      password: document.getElementById('nuevo-pass').value,
      rol: document.getElementById('nuevo-rol').value,
      sede_id: document.getElementById('nuevo-sede').value || null,
    };

    const { data, error } = await supabase.functions.invoke('crear-usuario', { body: payload });

    btn.disabled = false;
    btn.textContent = '+ Crear usuario';

    if (error || data?.error) {
      let detalle = data?.error || error?.message || 'Error al crear usuario.';
      if (error?.context && typeof error.context.json === 'function') {
        try {
          const bodyErr = await error.context.json();
          detalle = bodyErr?.error || bodyErr?.message || detalle;
        } catch (_) {}
      }
      return feedback(detalle, true);
    }

    e.target.reset();
    document.getElementById('nuevo-pass').type = 'password';
    document.getElementById('btn-toggle-pass').textContent = 'Mostrar';
    feedback(`Usuario ${payload.nombre} creado y listo para iniciar sesión.`);
    cargarTodo();
  };

  // Guardar edición rápida de usuario
  document.getElementById('form-editar-usuario').onsubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-user-id').value;
    const nombre = document.getElementById('edit-user-nombre').value.trim();
    const rol = id === perfilAdmin.id ? perfilAdmin.rol : document.getElementById('edit-user-rol').value;
    const sede_id = document.getElementById('edit-user-sede').value || null;

    const { error } = await supabase.from('perfiles').update({ nombre, rol }).eq('id', id);
    if (error) return feedback(error.message, true);

    if (rol === 'alumno') {
      const { error: errCfg } = await supabase
        .from('alumnos_config')
        .upsert({ alumno_id: id, sede_id }, { onConflict: 'alumno_id' });
      if (errCfg) return feedback(errCfg.message, true);
    }

    document.getElementById('box-editar-usuario').style.display = 'none';
    document.getElementById('edit-user-rol').disabled = false;
    feedback('Usuario actualizado correctamente.');
    cargarTodo();
  };

  // Alta de vínculo profesional-alumno
  document.getElementById('form-vinculo').onsubmit = async (e) => {
    e.preventDefault();
    const profesional_id = document.getElementById('vinc-profe').value;
    const alumno_id = document.getElementById('vinc-alumno').value;
    const rol_profesional = document.getElementById('vinc-rol').value;

    const { error } = await supabase
      .from('profesionales_alumnos')
      .upsert({ profesional_id, alumno_id, rol_profesional, activo: true }, { onConflict: 'profesional_id,alumno_id,rol_profesional' });

    if (error) return feedback(error.message, true);
    feedback('Vínculo guardado.');
    cargarTodo();
  };

  await cargarTodo();
}
