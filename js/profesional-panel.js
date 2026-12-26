import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

// Switches permitidos según el rol del profesional
const MODULOS_POR_ROL = {
  instructor: [
    { key: 'switch_fuerza', id: 'sw-fuerza', label: 'Fuerza' },
    { key: 'switch_hibrido', id: 'sw-hibrido', label: 'Híbrido' },
    { key: 'switch_actividad_extra', id: 'sw-actividad', label: 'Actividad Extra' },
    { key: 'switch_gamificacion', id: 'sw-gamificacion', label: 'Gamificación' }
  ],
  nutricionista: [
    { key: 'switch_nutricion', id: 'sw-nutricion', label: 'Nutrición' },
    { key: 'switch_mediciones', id: 'sw-mediciones', label: 'Mediciones' }
  ]
};

const DIAS_OPCIONES = [
  { label: 'Día 1', num: 1 },
  { label: 'Día 2', num: 2 },
  { label: 'Día 3', num: 3 },
  { label: 'Día 4', num: 4 },
  { label: 'Día 5', num: 5 },
  { label: 'Día 6', num: 6 },
  { label: 'Semanal', num: 0 }
];

export async function renderProfesionalPanel(container, perfilProfe, onLogout) {
  let tabActiva = 'alumnos'; // 'alumnos' | 'ficha'
  let busqueda = '';
  let misAlumnos = [];
  let alumnoSeleccionado = null;
  let moduloRutinaActivo = 'fuerza';
  let diaSeleccionado = 'Día 1';
  let rutinasAlumno = [];
  let catalogoEjercicios = [];

  const esNutri = perfilProfe.rol === 'nutricionista';
  const switchesPermitidos = MODULOS_POR_ROL[perfilProfe.rol] || [];

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">entrena.deb v2 — Panel ${esNutri ? 'Nutricionista' : 'Instructor'}</h2>
        <small>Sesión: ${esc(perfilProfe.nombre)} (${esc(perfilProfe.email)})</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <div class="row" style="margin-bottom:14px; gap:8px;">
      <button type="button" id="profe-nav-alumnos">Mis Alumnos (0)</button>
      <button type="button" id="profe-nav-ficha" class="secondary" style="display:none;">Ficha del Alumno</button>
    </div>

    <div id="profe-feedback"></div>

    <!-- VISTA 1: MIS ALUMNOS -->
    <div id="profe-vista-alumnos">
      <div class="card">
        <h3>Mis Alumnos Asignados</h3>
        <div class="row" style="margin-bottom:12px;">
          <input id="profe-buscar-alumno" type="text" maxlength="100" placeholder="Buscar alumno por nombre o correo..." style="flex:1; min-width:220px;" />
        </div>
        <div id="profe-lista-alumnos">Cargando tus alumnos...</div>
      </div>
    </div>

    <!-- VISTA 2: FICHA DEL ALUMNO -->
    <div id="profe-vista-ficha" style="display:none;"></div>
  `;

  document.getElementById('btn-salir').onclick = onLogout;

  const feedback = (texto, esError = false) => {
    const el = document.getElementById('profe-feedback');
    el.innerHTML = texto ? `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>` : '';
  };

  function cambiarTab(tab) {
    tabActiva = tab;
    document.getElementById('profe-vista-alumnos').style.display = tab === 'alumnos' ? 'block' : 'none';
    document.getElementById('profe-vista-ficha').style.display = tab === 'ficha' ? 'block' : 'none';
    document.getElementById('profe-nav-alumnos').classList.toggle('secondary', tab !== 'alumnos');
    document.getElementById('profe-nav-ficha').classList.toggle('secondary', tab !== 'ficha');
    if (tab === 'alumnos') feedback('');
  }

  document.getElementById('profe-nav-alumnos').onclick = () => cambiarTab('alumnos');
  document.getElementById('profe-nav-ficha').onclick = () => {
    if (alumnoSeleccionado) cambiarTab('ficha');
  };

  async function cargarCatalogo() {
    const { data, error } = await supabase
      .from('catalogo_ejercicios')
      .select('id, nombre, modulo')
      .order('nombre', { ascending: true });

    if (error) {
      feedback(`Error al cargar catálogo de ejercicios: ${error.message}`, true);
      catalogoEjercicios = [];
      return;
    }
    catalogoEjercicios = data || [];
  }

  function renderLista() {
    const q = busqueda.toLowerCase();
    const filtrados = misAlumnos.filter(item => {
      const a = item.alumno || {};
      return !q || (a.nombre || '').toLowerCase().includes(q) || (a.email || '').toLowerCase().includes(q);
    });

    document.getElementById('profe-lista-alumnos').innerHTML = filtrados.length
      ? `
        <table>
          <thead>
            <tr>
              <th>Alumno</th>
              <th>Sede</th>
              <th>Módulos activos</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            ${filtrados.map(item => {
              const a = item.alumno || {};
              const c = item.config || {};
              const modulos = [
                c.switch_fuerza && 'Fuerza',
                c.switch_hibrido && 'Híbrido',
                c.switch_actividad_extra && 'Act. Extra',
                c.switch_mediciones && 'Mediciones',
                c.switch_nutricion && 'Nutrición',
                c.switch_gamificacion && 'Gamificación'
              ].filter(Boolean);

              return `
                <tr>
                  <td>
                    <strong>${esc(a.nombre || '-')}</strong><br/>
                    <small style="opacity:0.75;">${esc(a.email || '')}</small>
                  </td>
                  <td>${esc(c.sede?.nombre || '-')}</td>
                  <td>${modulos.length ? modulos.map(m => `<span class="badge">${esc(m)}</span>`).join(' ') : '<small style="opacity:0.6;">Ninguno</small>'}</td>
                  <td>
                    <button type="button" class="secondary" data-ver-alumno="${esc(a.id)}">Ver ficha</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `
      : '<p style="opacity:0.7;">No tenés alumnos asignados todavía (o no coinciden con la búsqueda).</p>';

    document.querySelectorAll('[data-ver-alumno]').forEach(btn => {
      btn.onclick = () => abrirFichaAlumno(btn.dataset.verAlumno);
    });
  }

  document.getElementById('profe-buscar-alumno').oninput = (e) => {
    busqueda = e.target.value.trim();
    renderLista();
  };

  async function abrirFichaAlumno(alumnoId) {
    const encontrado = misAlumnos.find(x => x.alumno?.id === alumnoId);
    if (!encontrado) return;

    alumnoSeleccionado = encontrado;
    feedback('');

    const navFicha = document.getElementById('profe-nav-ficha');
    navFicha.style.display = 'inline-block';
    navFicha.textContent = `Ficha: ${encontrado.alumno.nombre || 'Alumno'}`;

    if (!esNutri) {
      const c = encontrado.config || {};
      if (c.switch_fuerza) moduloRutinaActivo = 'fuerza';
      else if (c.switch_hibrido) moduloRutinaActivo = 'hibrido';
      else if (c.switch_actividad_extra) moduloRutinaActivo = 'actividad_extra';
      else moduloRutinaActivo = 'fuerza';

      await cargarRutinasAlumno(alumnoId);
    } else {
      rutinasAlumno = [];
    }

    renderFicha();
    cambiarTab('ficha');
  }

  async function cargarRutinasAlumno(alumnoId) {
    const { data, error } = await supabase
      .from('rutinas_asignadas')
      .select('*')
      .eq('alumno_id', alumnoId)
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      feedback(`Error al cargar rutinas: ${error.message}`, true);
      rutinasAlumno = [];
      return;
    }
    rutinasAlumno = data || [];
  }

  function renderFicha(enfocarEjercicio = false) {
    const a = alumnoSeleccionado.alumno;
    const c = alumnoSeleccionado.config || {};
    const vista = document.getElementById('profe-vista-ficha');

    const modulosEntreno = [
      { key: 'fuerza', label: 'Fuerza', activo: !!c.switch_fuerza },
      { key: 'hibrido', label: 'Híbrido', activo: !!c.switch_hibrido },
      { key: 'actividad_extra', label: 'Actividad Extra', activo: !!c.switch_actividad_extra }
    ];

    const activosEntreno = modulosEntreno.filter(m => m.activo);
    if (activosEntreno.length && !activosEntreno.some(m => m.key === moduloRutinaActivo)) {
      moduloRutinaActivo = activosEntreno[0].key;
    }

    const usaCatalogo = moduloRutinaActivo === 'fuerza' || moduloRutinaActivo === 'hibrido';
    const ejerciciosModulo = usaCatalogo
      ? catalogoEjercicios.filter(e => (e.modulo || '').toLowerCase() === moduloRutinaActivo)
      : [];

    const configCampos = {
      fuerza: {
        titulo: 'Rutina de Fuerza',
        phEjercicio: `Buscar en catálogo de Fuerza (${ejerciciosModulo.length})...`,
        phSeries: 'Ej: 4',
        phObjetivo: 'Ej: 8-10 reps',
        phIntensidad: 'Ej: RIR 1-2',
        lblSeries: 'Series',
        lblObjetivo: 'Reps',
        lblIntensidad: 'RIR / Carga'
      },
      hibrido: {
        titulo: 'Bloques de Híbrido',
        phEjercicio: `Buscar en catálogo Híbrido (${ejerciciosModulo.length})...`,
        phSeries: 'Ej: 4 rondas',
        phObjetivo: 'Ej: 500m o 30 reps',
        phIntensidad: 'Ej: Ritmo fuerte / EMOM',
        lblSeries: 'Rondas / Bloques',
        lblObjetivo: 'Metros / Reps',
        lblIntensidad: 'Formato / Ritmo'
      },
      actividad_extra: {
        titulo: 'Actividades Extra / Check-ins',
        phEjercicio: 'Ej: Caminata rápida / Movilidad cadera',
        phSeries: 'Ej: 1 sesión',
        phObjetivo: 'Ej: 45 min / 8000 pasos',
        phIntensidad: 'Ej: Zona 2 / Suave',
        lblSeries: 'Frecuencia',
        lblObjetivo: 'Duración / Meta',
        lblIntensidad: 'Intensidad'
      }
    };

    const cfg = configCampos[moduloRutinaActivo] || configCampos.fuerza;
    const itemsModulo = rutinasAlumno.filter(r => r.modulo === moduloRutinaActivo);

    // Agrupar rutinas del módulo por día
    const gruposPorDia = [];
    const mapaGrupos = new Map();
    itemsModulo.forEach(item => {
      const claveDia = item.dia || 'Sin día';
      if (!mapaGrupos.has(claveDia)) {
        const grupo = { dia: claveDia, items: [] };
        mapaGrupos.set(claveDia, grupo);
        gruposPorDia.push(grupo);
      }
      mapaGrupos.get(claveDia).items.push(item);
    });

    const bloqueRutinasHtml = esNutri ? '' : `
      <!-- BLOQUE 2: ASIGNAR RUTINAS POR MÓDULO (solo instructores) -->
      <div class="card">
        <h4 style="margin-top:0;">2. Asignar rutinas por módulo</h4>

        ${activosEntreno.length === 0 ? `
          <p style="opacity:0.75;">Activá al menos un módulo de entrenamiento arriba (<strong>Fuerza</strong>, <strong>Híbrido</strong> o <strong>Actividad Extra</strong>) y tocá <strong>Guardar módulos</strong> para asignarle rutinas.</p>
        ` : `
          <div class="row" style="gap:8px; margin-bottom:14px;">
            ${activosEntreno.map(m => `
              <button type="button" data-tab-modulo="${esc(m.key)}" class="${moduloRutinaActivo === m.key ? '' : 'secondary'}">
                ${esc(m.label)} (${rutinasAlumno.filter(r => r.modulo === m.key).length})
              </button>
            `).join('')}
          </div>

          <form id="form-agregar-rutina" style="margin-bottom:16px;">
            <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <select id="rut-dia" required style="min-width:120px;">
                ${DIAS_OPCIONES.map(d => `
                  <option value="${esc(d.label)}" ${diaSeleccionado === d.label ? 'selected' : ''}>${esc(d.label)}</option>
                `).join('')}
              </select>
              <input
                id="rut-ejercicio"
                type="text"
                maxlength="120"
                ${usaCatalogo ? 'list="catalogo-ejercicios-list" autocomplete="off"' : ''}
                placeholder="${esc(cfg.phEjercicio)}"
                required
                style="flex:2; min-width:200px;"
              />
              ${usaCatalogo ? `
                <datalist id="catalogo-ejercicios-list">
                  ${ejerciciosModulo.map(ej => `<option value="${esc(ej.nombre)}"></option>`).join('')}
                </datalist>
              ` : ''}
              <input id="rut-series" type="text" maxlength="40" placeholder="${esc(cfg.lblSeries)} (${esc(cfg.phSeries)})" style="flex:1; min-width:110px;" />
              <input id="rut-objetivo" type="text" maxlength="60" placeholder="${esc(cfg.lblObjetivo)} (${esc(cfg.phObjetivo)})" style="flex:1; min-width:120px;" />
              <input id="rut-intensidad" type="text" maxlength="60" placeholder="${esc(cfg.lblIntensidad)} (${esc(cfg.phIntensidad)})" style="flex:1; min-width:120px;" />
            </div>
            <div class="row" style="gap:8px; flex-wrap:wrap;">
              <input id="rut-notas" type="text" maxlength="250" placeholder="Notas opcionales (técnica, descanso, cuidados...)" style="flex:1; min-width:220px;" />
              <button type="submit" id="btn-agregar-rutina">+ Agregar a ${esc(cfg.titulo)}</button>
            </div>
          </form>

          ${gruposPorDia.length === 0 ? `
            <p style="opacity:0.7;">Todavía no hay ítems cargados en <strong>${esc(cfg.titulo)}</strong> para este alumno.</p>
          ` : `
            ${gruposPorDia.map(grupo => `
              <h5 style="margin:14px 0 6px 0;"><span class="badge">${esc(grupo.dia)}</span></h5>
              <table style="margin-bottom:12px;">
                <thead>
                  <tr>
                    <th>Ejercicio / Bloque</th>
                    <th>${esc(cfg.lblSeries)}</th>
                    <th>${esc(cfg.lblObjetivo)}</th>
                    <th>${esc(cfg.lblIntensidad)}</th>
                    <th>Notas</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${grupo.items.map(item => `
                    <tr>
                      <td>
                        <strong>${esc(item.ejercicio)}</strong>
                        ${usaCatalogo && !item.ejercicio_id ? '<br/><small style="opacity:0.6;">(Sin vínculo a catálogo)</small>' : ''}
                      </td>
                      <td>${esc(item.series || '-')}</td>
                      <td>${esc(item.objetivo || '-')}</td>
                      <td>${esc(item.intensidad || '-')}</td>
                      <td><small style="opacity:0.8;">${esc(item.notas || '-')}</small></td>
                      <td>
                        <button type="button" class="secondary" data-borrar-rutina="${esc(item.id)}">Quitar</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            `).join('')}
          `}
        `}
      </div>
    `;

    vista.innerHTML = `
      <!-- BLOQUE 1: DATOS Y MÓDULOS -->
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:12px;">
          <div>
            <h3 style="margin:0;">${esc(a.nombre)}</h3>
            <small style="opacity:0.75;">${esc(a.email)} — Sede: ${esc(c.sede?.nombre || 'Sin sede')}</small>
          </div>
          <button type="button" id="btn-volver-alumnos" class="secondary">← Volver a Mis Alumnos</button>
        </div>

        <h4 style="margin:10px 0 8px 0;">1. Módulos habilitados para este alumno</h4>
        <div class="row" style="gap:14px; flex-wrap:wrap; margin-bottom:12px;">
          ${switchesPermitidos.map(sw => `
            <label><input type="checkbox" id="${esc(sw.id)}" ${c[sw.key] ? 'checked' : ''} /> ${esc(sw.label)}</label>
          `).join('')}
        </div>
        <button type="button" id="btn-guardar-modulos">Guardar módulos</button>
      </div>

      ${bloqueRutinasHtml}
    `;

    // Eventos de la ficha
    document.getElementById('btn-volver-alumnos').onclick = () => cambiarTab('alumnos');

    const btnGuardarModulos = document.getElementById('btn-guardar-modulos');
    btnGuardarModulos.onclick = async () => {
      const payload = {};
      switchesPermitidos.forEach(sw => {
        const inputEl = document.getElementById(sw.id);
        if (inputEl) payload[sw.key] = inputEl.checked;
      });

      btnGuardarModulos.disabled = true;
      const { data, error } = await supabase
        .from('alumnos_config')
        .update(payload)
        .eq('alumno_id', a.id)
        .select();
      btnGuardarModulos.disabled = false;

      if (error) return feedback(`Error al guardar módulos: ${error.message}`, true);
      if (!data || data.length === 0) {
        return feedback('No se guardó: sin permiso o el alumno no tiene configuración.', true);
      }

      alumnoSeleccionado.config = { ...alumnoSeleccionado.config, ...payload };
      feedback('Módulos actualizados correctamente.');
      renderLista();
      renderFicha();
    };

    if (!esNutri) {
      document.querySelectorAll('[data-tab-modulo]').forEach(btn => {
        btn.onclick = () => {
          moduloRutinaActivo = btn.dataset.tabModulo;
          renderFicha();
        };
      });

      const selectDia = document.getElementById('rut-dia');
      if (selectDia) {
        selectDia.onchange = (e) => {
          diaSeleccionado = e.target.value;
        };
      }

      const formRutina = document.getElementById('form-agregar-rutina');
      if (formRutina) {
        formRutina.onsubmit = async (e) => {
          e.preventDefault();
          const btnAgregar = document.getElementById('btn-agregar-rutina');
          const diaValor = document.getElementById('rut-dia').value;
          diaSeleccionado = diaValor;

          const textoEjercicio = document.getElementById('rut-ejercicio').value.trim();
          let ejercicioId = null;
          let nombreFinal = textoEjercicio;

          if (usaCatalogo) {
            const match = ejerciciosModulo.find(
              ej => (ej.nombre || '').trim().toLowerCase() === textoEjercicio.toLowerCase()
            );
            if (!match) {
              return feedback('Elegí un ejercicio de la lista del catálogo para vincular su video e historial.', true);
            }
            ejercicioId = match.id;
            nombreFinal = match.nombre;
          }

          const opcionDia = DIAS_OPCIONES.find(d => d.label === diaValor);
          const diaNum = opcionDia ? opcionDia.num : 0;

          // Calcular orden máximo del mismo día y módulo + 1
          const itemsMismoDia = rutinasAlumno.filter(
            r => r.modulo === moduloRutinaActivo && r.dia === diaValor
          );
          const maxOrden = itemsMismoDia.reduce((max, r) => Math.max(max, Number(r.orden) || 0), 0);

          const nuevoItem = {
            alumno_id: a.id,
            profesional_id: perfilProfe.id,
            modulo: moduloRutinaActivo,
            dia: diaValor,
            dia_num: diaNum,
            ejercicio_id: ejercicioId,
            ejercicio: nombreFinal,
            series: document.getElementById('rut-series').value.trim() || null,
            objetivo: document.getElementById('rut-objetivo').value.trim() || null,
            intensidad: document.getElementById('rut-intensidad').value.trim() || null,
            notas: document.getElementById('rut-notas').value.trim() || null,
            orden: maxOrden + 1,
            activo: true
          };

          btnAgregar.disabled = true;
          const { data, error } = await supabase
            .from('rutinas_asignadas')
            .insert(nuevoItem)
            .select();
          btnAgregar.disabled = false;

          if (error) return feedback(`Error al agregar ítem: ${error.message}`, true);
          if (!data || data.length === 0) {
            return feedback('No se guardó: sin permiso o el alumno no tiene configuración.', true);
          }

          feedback('Ítem agregado a la rutina.');
          await cargarRutinasAlumno(a.id);
          renderFicha(true);
        };
      }

      document.querySelectorAll('[data-borrar-rutina]').forEach(btn => {
        btn.onclick = async () => {
          if (!confirm('¿Quitar este ejercicio de la rutina del alumno?')) return;

          btn.disabled = true;
          const { data, error } = await supabase
            .from('rutinas_asignadas')
            .update({ activo: false })
            .eq('id', btn.dataset.borrarRutina)
            .select();
          btn.disabled = false;

          if (error) return feedback(`Error al quitar ítem: ${error.message}`, true);
          if (!data || data.length === 0) {
            return feedback('No se guardó: sin permiso o el alumno no tiene configuración.', true);
          }

          feedback('Ítem quitado de la rutina.');
          await cargarRutinasAlumno(a.id);
          renderFicha();
        };
      });

      if (enfocarEjercicio) {
        const inputEj = document.getElementById('rut-ejercicio');
        if (inputEj) inputEj.focus();
      }
    }
  }

  async function cargarMisAlumnos() {
    const { data: vinculos, error } = await supabase
      .from('profesionales_alumnos')
      .select('alumno_id, alumno:alumno_id(id, nombre, email, activo)')
      .eq('profesional_id', perfilProfe.id)
      .eq('activo', true);

    if (error) return feedback(`Error al cargar alumnos: ${error.message}`, true);

    const ids = (vinculos || []).map(v => v.alumno_id);
    let mapaConfigs = {};

    if (ids.length > 0) {
      const { data: configs, error: errConfigs } = await supabase
        .from('alumnos_config')
        .select('*, sede:sede_id(nombre)')
        .in('alumno_id', ids);

      if (errConfigs) return feedback(`Error al cargar configuración de alumnos: ${errConfigs.message}`, true);

      (configs || []).forEach(c => { mapaConfigs[c.alumno_id] = c; });
    }

    misAlumnos = (vinculos || [])
      .filter(v => v.alumno && v.alumno.activo !== false)
      .map(v => ({ ...v, config: mapaConfigs[v.alumno_id] || {} }));

    document.getElementById('profe-nav-alumnos').textContent = `Mis Alumnos (${misAlumnos.length})`;
    renderLista();
  }

  if (!esNutri) {
    await cargarCatalogo();
  }
  await cargarMisAlumnos();
}
