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
  let tabActiva = 'alumnos'; // 'alumnos' | 'ficha' | 'plantillas'
  let busqueda = '';
  let misAlumnos = [];
  let alumnoSeleccionado = null;
  let moduloRutinaActivo = 'fuerza';
  let diaSeleccionado = 'Día 1';
  let rutinasAlumno = [];
  let catalogoEjercicios = [];

  // Estado Plantillas
  let plantillas = [];
  let plantillaActiva = null;
  let plantillaSemanaId = null;
  let plantillaDias = [];
  let plantillaEjercicios = [];
  let diaPlantillaSel = 'Día 1';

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

    <div class="row" style="margin-bottom:14px; gap:8px; flex-wrap:wrap;">
      <button type="button" id="profe-nav-alumnos">Mis Alumnos (0)</button>
      ${!esNutri ? `<button type="button" id="profe-nav-plantillas" class="secondary">Plantillas (0)</button>` : ''}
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

    <!-- VISTA 2: PLANTILLAS (solo instructores) -->
    <div id="profe-vista-plantillas" style="display:none;"></div>

    <!-- VISTA 3: FICHA DEL ALUMNO -->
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
    document.getElementById('profe-vista-plantillas').style.display = tab === 'plantillas' ? 'block' : 'none';
    document.getElementById('profe-vista-ficha').style.display = tab === 'ficha' ? 'block' : 'none';

    document.getElementById('profe-nav-alumnos').classList.toggle('secondary', tab !== 'alumnos');
    const navPlan = document.getElementById('profe-nav-plantillas');
    if (navPlan) navPlan.classList.toggle('secondary', tab !== 'plantillas');
    document.getElementById('profe-nav-ficha').classList.toggle('secondary', tab !== 'ficha');

    if (tab === 'alumnos') feedback('');
    if (tab === 'plantillas') renderPlantillas();
  }

  document.getElementById('profe-nav-alumnos').onclick = () => cambiarTab('alumnos');
  const navPlantillas = document.getElementById('profe-nav-plantillas');
  if (navPlantillas) navPlantillas.onclick = () => cambiarTab('plantillas');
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

  // ==================== PLANTILLAS DE RUTINAS ====================
  async function cargarPlantillas() {
    const { data, error } = await supabase
      .from('plantillas_rutinas')
      .select('*')
      .eq('activo', true)
      .order('creado_en', { ascending: false });

    if (error) {
      feedback(`Error al cargar plantillas: ${error.message}`, true);
      plantillas = [];
      return;
    }
    plantillas = data || [];
    const navPlan = document.getElementById('profe-nav-plantillas');
    if (navPlan) navPlan.textContent = `Plantillas (${plantillas.length})`;
  }

  async function cargarDetallePlantilla(plantilla) {
    plantillaActiva = plantilla;
    plantillaSemanaId = null;
    plantillaDias = [];
    plantillaEjercicios = [];

    // 1. Buscar o crear Semana 1
    let { data: semanas, error: errSem } = await supabase
      .from('plantilla_semanas')
      .select('*')
      .eq('plantilla_id', plantilla.id)
      .order('nro_semana', { ascending: true })
      .limit(1);

    if (errSem) return feedback(`Error al cargar semana de plantilla: ${errSem.message}`, true);

    if (!semanas || semanas.length === 0) {
      const { data: nuevaSem, error: errIns } = await supabase
        .from('plantilla_semanas')
        .insert({ plantilla_id: plantilla.id, nro_semana: 1 })
        .select()
        .single();
      if (errIns) return feedback(`Error al inicializar plantilla: ${errIns.message}`, true);
      plantillaSemanaId = nuevaSem.id;
    } else {
      plantillaSemanaId = semanas[0].id;
    }

    // 2. Cargar días de la semana 1
    const { data: dias, error: errDias } = await supabase
      .from('plantilla_dias')
      .select('*')
      .eq('plantilla_semana_id', plantillaSemanaId)
      .order('nro_dia', { ascending: true });

    if (errDias) return feedback(`Error al cargar días: ${errDias.message}`, true);
    plantillaDias = dias || [];

    // 3. Cargar ejercicios de esos días
    if (plantillaDias.length > 0) {
      const diaIds = plantillaDias.map(d => d.id);
      const { data: ejs, error: errEjs } = await supabase
        .from('plantilla_dia_ejercicios')
        .select('*')
        .in('plantilla_dia_id', diaIds)
        .order('orden', { ascending: true });

      if (errEjs) return feedback(`Error al cargar ejercicios de plantilla: ${errEjs.message}`, true);
      plantillaEjercicios = ejs || [];
    }
  }

  async function clonarPlantillaAAlumno(plantillaId, alumnoId, reemplazar = true) {
    const plan = plantillas.find(p => p.id === plantillaId);
    if (!plan) return feedback('Plantilla no encontrada.', true);

    const moduloPlan = (plan.objetivo || 'fuerza').toLowerCase() === 'hibrido' ? 'hibrido' : 'fuerza';

    // Traer semana 1 -> días -> ejercicios
    const { data: semanas } = await supabase
      .from('plantilla_semanas')
      .select('id')
      .eq('plantilla_id', plantillaId)
      .order('nro_semana', { ascending: true })
      .limit(1);

    if (!semanas || semanas.length === 0) {
      return feedback('Esta plantilla todavía no tiene ejercicios cargados.', true);
    }

    const { data: dias } = await supabase
      .from('plantilla_dias')
      .select('*')
      .eq('plantilla_semana_id', semanas[0].id)
      .order('nro_dia', { ascending: true });

    if (!dias || dias.length === 0) {
      return feedback('Esta plantilla todavía no tiene días ni ejercicios cargados.', true);
    }

    const { data: ejs } = await supabase
      .from('plantilla_dia_ejercicios')
      .select('*')
      .in('plantilla_dia_id', dias.map(d => d.id))
      .order('orden', { ascending: true });

    if (!ejs || ejs.length === 0) {
      return feedback('Esta plantilla no tiene ejercicios para clonar.', true);
    }

    const mapaDias = new Map(dias.map(d => [d.id, d]));
    const mapaCat = new Map(catalogoEjercicios.map(e => [e.id, e.nombre]));

    if (reemplazar) {
      const { error: errDes } = await supabase
        .from('rutinas_asignadas')
        .update({ activo: false })
        .eq('alumno_id', alumnoId)
        .eq('modulo', moduloPlan)
        .eq('activo', true);

      if (errDes) return feedback(`Error al limpiar rutina anterior: ${errDes.message}`, true);
    }

    const rows = ejs.map(ej => {
      const d = mapaDias.get(ej.plantilla_dia_id) || { nombre_dia: 'Día 1', nro_dia: 1 };
      return {
        alumno_id: alumnoId,
        profesional_id: perfilProfe.id,
        modulo: moduloPlan,
        dia: d.nombre_dia || `Día ${d.nro_dia}`,
        dia_num: d.nro_dia ?? 1,
        ejercicio_id: ej.ejercicio_id,
        ejercicio: mapaCat.get(ej.ejercicio_id) || 'Ejercicio',
        series: ej.series_objetivo != null ? String(ej.series_objetivo) : null,
        objetivo: ej.reps_objetivo || null,
        intensidad: ej.bloque || null,
        notas: ej.notas || null,
        orden: ej.orden || 1,
        activo: true
      };
    });

    const { error: errIns } = await supabase.from('rutinas_asignadas').insert(rows);
    if (errIns) return feedback(`Error al clonar plantilla: ${errIns.message}`, true);

    const alumnoObj = misAlumnos.find(x => x.alumno?.id === alumnoId);
    feedback(`¡Plantilla "${plan.nombre}" clonada (${rows.length} ejercicios) a ${alumnoObj?.alumno?.nombre || 'el alumno'}!`);
    return true;
  }

  function renderPlantillas(enfocarEj = false) {
    const cont = document.getElementById('profe-vista-plantillas');
    if (!cont) return;

    const moduloPlan = (plantillaActiva?.objetivo || 'fuerza').toLowerCase() === 'hibrido' ? 'hibrido' : 'fuerza';
    const ejsCatalogoMod = catalogoEjercicios.filter(e => (e.modulo || '').toLowerCase() === moduloPlan);
    const mapaCat = new Map(catalogoEjercicios.map(e => [e.id, e.nombre]));

    cont.innerHTML = `
      <!-- 1. CREAR PLANTILLA -->
      <div class="card">
        <h3 style="margin-top:0;">Nueva Plantilla de Rutina</h3>
        <form id="form-nueva-plantilla" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <input id="plan-nombre" type="text" maxlength="100" placeholder="Nombre (ej: Hipertrofia 3 días)" required style="flex:2; min-width:200px;" />
          <select id="plan-modulo" style="min-width:130px;">
            <option value="fuerza">Fuerza</option>
            <option value="hibrido">Híbrido</option>
          </select>
          <input id="plan-desc" type="text" maxlength="200" placeholder="Descripción opcional (nivel, objetivo...)" style="flex:2; min-width:200px;" />
          <button type="submit" id="btn-crear-plantilla">+ Crear plantilla</button>
        </form>
      </div>

      <!-- 2. LISTA DE PLANTILLAS -->
      <div class="card">
        <h3 style="margin-top:0;">Mis Plantillas (${plantillas.length})</h3>
        ${plantillas.length === 0 ? `
          <p style="opacity:0.75; margin:0;">Todavía no creaste plantillas. Armá la primera arriba para clonarla a tus alumnos en 1 clic.</p>
        ` : `
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Módulo</th>
                <th>Descripción</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${plantillas.map(p => {
                const mod = (p.objetivo || 'fuerza').toLowerCase() === 'hibrido' ? 'Híbrido' : 'Fuerza';
                const esActiva = plantillaActiva?.id === p.id;
                return `
                  <tr style="${esActiva ? 'background:rgba(56,189,248,0.08);' : ''}">
                    <td><strong>${esc(p.nombre)}</strong></td>
                    <td><span class="badge">${esc(mod)}</span></td>
                    <td><small style="opacity:0.8;">${esc(p.descripcion || '-')}</small></td>
                    <td class="row" style="gap:6px; flex-wrap:wrap;">
                      <button type="button" class="${esActiva ? '' : 'secondary'}" data-abrir-plan="${esc(p.id)}">
                        ${esActiva ? 'Editando' : 'Abrir / Clonar'}
                      </button>
                      <button type="button" class="secondary" data-borrar-plan="${esc(p.id)}">Eliminar</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        `}
      </div>

      <!-- 3. EDITOR + CLONADOR DE LA PLANTILLA SELECCIONADA -->
      ${plantillaActiva ? `
        <div class="card" style="border:1px solid rgba(56,189,248,0.45);">
          <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
            <div>
              <h3 style="margin:0;">${esc(plantillaActiva.nombre)} <span class="badge">${moduloPlan === 'hibrido' ? 'Híbrido' : 'Fuerza'}</span></h3>
              ${plantillaActiva.descripcion ? `<small style="opacity:0.75;">${esc(plantillaActiva.descripcion)}</small>` : ''}
            </div>
            <button type="button" id="btn-cerrar-plan" class="secondary">Cerrar editor</button>
          </div>

          <!-- CLONAR A ALUMNO -->
          <div style="padding:10px; border-radius:6px; background:rgba(34,197,94,0.08); border:1px solid rgba(34,197,94,0.3); margin-bottom:16px;">
            <form id="form-clonar-plan" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
              <strong>Clonar a alumno:</strong>
              <select id="clon-alumno" required style="min-width:200px;">
                <option value="">Seleccionar alumno...</option>
                ${misAlumnos.map(x => `<option value="${esc(x.alumno.id)}">${esc(x.alumno.nombre)}</option>`).join('')}
              </select>
              <label style="display:flex; align-items:center; gap:6px; font-size:0.88rem; cursor:pointer;">
                <input id="clon-reemplazar" type="checkbox" checked />
                Reemplazar rutina actual de ${moduloPlan === 'hibrido' ? 'Híbrido' : 'Fuerza'}
              </label>
              <button type="submit" id="btn-clonar-plan">⚡ Clonar plantilla</button>
            </form>
          </div>

          <!-- AGREGAR EJERCICIO A LA PLANTILLA -->
          <form id="form-agregar-ej-plan" style="margin-bottom:16px;">
            <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <select id="pej-dia" required style="min-width:115px;">
                ${DIAS_OPCIONES.map(d => `<option value="${esc(d.label)}" ${diaPlantillaSel === d.label ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}
              </select>
              <input id="pej-ejercicio" type="text" list="cat-plan-list" autocomplete="off" placeholder="Buscar ejercicio en catálogo (${ejsCatalogoMod.length})..." required style="flex:2; min-width:200px;" />
              <datalist id="cat-plan-list">
                ${ejsCatalogoMod.map(ej => `<option value="${esc(ej.nombre)}"></option>`).join('')}
              </datalist>
              <input id="pej-series" type="number" min="1" max="50" placeholder="${moduloPlan === 'hibrido' ? 'Rondas (núm.)' : 'Series (núm.)'}" style="width:120px;" />
              <input id="pej-reps" type="text" maxlength="60" placeholder="${moduloPlan === 'hibrido' ? 'Metros / Reps' : 'Reps (ej: 8-10)'}" style="flex:1; min-width:120px;" />
              <input id="pej-intensidad" type="text" maxlength="60" placeholder="${moduloPlan === 'hibrido' ? 'Formato / Ritmo' : 'RIR / Carga'}" style="flex:1; min-width:120px;" />
            </div>
            <div class="row" style="gap:8px; flex-wrap:wrap;">
              <input id="pej-notas" type="text" maxlength="250" placeholder="Notas opcionales..." style="flex:1; min-width:200px;" />
              <button type="submit" id="btn-agregar-ej-plan">+ Agregar a plantilla</button>
            </div>
          </form>

          <!-- LISTA DE EJERCICIOS AGRUPADOS POR DÍA -->
          ${plantillaDias.length === 0 || plantillaEjercicios.length === 0 ? `
            <p style="opacity:0.7;">Todavía no agregaste ejercicios a esta plantilla.</p>
          ` : `
            ${plantillaDias.map(d => {
              const ejsDia = plantillaEjercicios.filter(e => e.plantilla_dia_id === d.id);
              if (ejsDia.length === 0) return '';
              return `
                <h5 style="margin:12px 0 6px 0;"><span class="badge">${esc(d.nombre_dia || `Día ${d.nro_dia}`)}</span></h5>
                <table style="margin-bottom:10px;">
                  <thead>
                    <tr>
                      <th>Ejercicio</th>
                      <th>${moduloPlan === 'hibrido' ? 'Rondas' : 'Series'}</th>
                      <th>${moduloPlan === 'hibrido' ? 'Metros / Reps' : 'Reps'}</th>
                      <th>${moduloPlan === 'hibrido' ? 'Formato' : 'RIR / Carga'}</th>
                      <th>Notas</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${ejsDia.map(ej => `
                      <tr>
                        <td><strong>${esc(mapaCat.get(ej.ejercicio_id) || 'Ejercicio')}</strong></td>
                        <td>${esc(ej.series_objetivo ?? '-')}</td>
                        <td>${esc(ej.reps_objetivo || '-')}</td>
                        <td>${esc(ej.bloque || '-')}</td>
                        <td><small style="opacity:0.8;">${esc(ej.notas || '-')}</small></td>
                        <td>
                          <button type="button" class="secondary" data-quitar-ej-plan="${esc(ej.id)}">Quitar</button>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `;
            }).join('')}
          `}
        </div>
      ` : ''}
    `;

    // Evento: Crear plantilla
    document.getElementById('form-nueva-plantilla').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-crear-plantilla');
      const nombre = document.getElementById('plan-nombre').value.trim();
      const modulo = document.getElementById('plan-modulo').value;
      const descripcion = document.getElementById('plan-desc').value.trim() || null;

      btn.disabled = true;
      const { data: creada, error } = await supabase
        .from('plantillas_rutinas')
        .insert({
          nombre,
          objetivo: modulo,
          descripcion,
          duracion_semanas: 1,
          creado_por: perfilProfe.id,
          activo: true
        })
        .select()
        .single();
      btn.disabled = false;

      if (error) return feedback(`Error al crear plantilla: ${error.message}`, true);

      await cargarPlantillas();
      await cargarDetallePlantilla(creada);
      feedback(`Plantilla "${nombre}" creada. Ya podés agregarle ejercicios.`);
      renderPlantillas(true);
    };

    // Eventos: Abrir / Eliminar plantilla
    cont.querySelectorAll('[data-abrir-plan]').forEach(btn => {
      btn.onclick = async () => {
        const plan = plantillas.find(p => p.id === btn.dataset.abrirPlan);
        if (!plan) return;
        feedback('');
        await cargarDetallePlantilla(plan);
        renderPlantillas();
      };
    });

    cont.querySelectorAll('[data-borrar-plan]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('¿Eliminar esta plantilla? No afecta las rutinas ya clonadas a alumnos.')) return;
        const id = btn.dataset.borrarPlan;
        const { error } = await supabase.from('plantillas_rutinas').update({ activo: false }).eq('id', id);
        if (error) return feedback(`Error al eliminar plantilla: ${error.message}`, true);

        if (plantillaActiva?.id === id) plantillaActiva = null;
        await cargarPlantillas();
        feedback('Plantilla eliminada.');
        renderPlantillas();
      };
    });

    if (plantillaActiva) {
      document.getElementById('btn-cerrar-plan').onclick = () => {
        plantillaActiva = null;
        renderPlantillas();
      };

      document.getElementById('pej-dia').onchange = (e) => {
        diaPlantillaSel = e.target.value;
      };

      // Clonar a alumno
      document.getElementById('form-clonar-plan').onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-clonar-plan');
        const alumnoId = document.getElementById('clon-alumno').value;
        const reemplazar = document.getElementById('clon-reemplazar').checked;
        if (!alumnoId) return;

        btn.disabled = true;
        await clonarPlantillaAAlumno(plantillaActiva.id, alumnoId, reemplazar);
        btn.disabled = false;
      };

      // Agregar ejercicio a la plantilla
      document.getElementById('form-agregar-ej-plan').onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-agregar-ej-plan');
        const diaLabel = document.getElementById('pej-dia').value;
        diaPlantillaSel = diaLabel;

        const txtEj = document.getElementById('pej-ejercicio').value.trim();
        const match = ejsCatalogoMod.find(ej => (ej.nombre || '').trim().toLowerCase() === txtEj.toLowerCase());
        if (!match) {
          return feedback('Elegí un ejercicio de la lista del catálogo.', true);
        }

        const opcionDia = DIAS_OPCIONES.find(d => d.label === diaLabel);
        const nroDia = opcionDia ? opcionDia.num : 1;

        btn.disabled = true;

        // Buscar o crear el día en plantilla_dias
        let diaRow = plantillaDias.find(d => (d.nombre_dia || `Día ${d.nro_dia}`) === diaLabel);
        if (!diaRow) {
          const { data: nuevoDia, error: errDia } = await supabase
            .from('plantilla_dias')
            .insert({
              plantilla_semana_id: plantillaSemanaId,
              nro_dia: nroDia,
              nombre_dia: diaLabel
            })
            .select()
            .single();

          if (errDia) {
            btn.disabled = false;
            return feedback(`Error al crear día: ${errDia.message}`, true);
          }
          diaRow = nuevoDia;
        }

        const ejsMismoDia = plantillaEjercicios.filter(x => x.plantilla_dia_id === diaRow.id);
        const maxOrden = ejsMismoDia.reduce((max, x) => Math.max(max, Number(x.orden) || 0), 0);
        const seriesVal = document.getElementById('pej-series').value.trim();

        const { error: errEj } = await supabase
          .from('plantilla_dia_ejercicios')
          .insert({
            plantilla_dia_id: diaRow.id,
            ejercicio_id: match.id,
            orden: maxOrden + 1,
            series_objetivo: seriesVal !== '' ? parseInt(seriesVal, 10) : null,
            reps_objetivo: document.getElementById('pej-reps').value.trim() || null,
            bloque: document.getElementById('pej-intensidad').value.trim() || null,
            notas: document.getElementById('pej-notas').value.trim() || null
          });

        btn.disabled = false;
        if (errEj) return feedback(`Error al agregar ejercicio: ${errEj.message}`, true);

        await cargarDetallePlantilla(plantillaActiva);
        feedback('Ejercicio agregado a la plantilla.');
        renderPlantillas(true);
      };

      // Quitar ejercicio de la plantilla
      cont.querySelectorAll('[data-quitar-ej-plan]').forEach(btn => {
        btn.onclick = async () => {
          btn.disabled = true;
          const { error } = await supabase
            .from('plantilla_dia_ejercicios')
            .delete()
            .eq('id', btn.dataset.quitarEjPlan);
          btn.disabled = false;

          if (error) return feedback(`Error al quitar ejercicio: ${error.message}`, true);

          await cargarDetallePlantilla(plantillaActiva);
          feedback('Ejercicio quitado de la plantilla.');
          renderPlantillas();
        };
      });

      if (enfocarEj) {
        const inp = document.getElementById('pej-ejercicio');
        if (inp) inp.focus();
      }
    }
  }

  // ==================== MIS ALUMNOS ====================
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

  // ==================== FICHA DEL ALUMNO ====================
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

    const plantillasModulo = usaCatalogo
      ? plantillas.filter(p => ((p.objetivo || 'fuerza').toLowerCase() === 'hibrido' ? 'hibrido' : 'fuerza') === moduloRutinaActivo)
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
      <!-- BLOQUE 2: ASIGNAR RUTINAS POR MÓDULO -->
      <div class="card">
        <h4 style="margin-top:0;">2. Asignar rutinas por módulo</h4>

        ${activosEntreno.length === 0 ? `
          <p style="opacity:0.75;">Activá al menos un módulo de entrenamiento arriba (<strong>Fuerza</strong>, <strong>Híbrido</strong> o <strong>Actividad Extra</strong>) y tocá <strong>Guardar módulos</strong> para asignarle rutinas.</p>
        ` : `
          <div class="row" style="gap:8px; margin-bottom:14px; flex-wrap:wrap;">
            ${activosEntreno.map(m => `
              <button type="button" data-tab-modulo="${esc(m.key)}" class="${moduloRutinaActivo === m.key ? '' : 'secondary'}">
                ${esc(m.label)} (${rutinasAlumno.filter(r => r.modulo === m.key).length})
              </button>
            `).join('')}
          </div>

          ${usaCatalogo && plantillasModulo.length > 0 ? `
            <div style="padding:10px; border-radius:6px; background:rgba(34,197,94,0.08); border:1px solid rgba(34,197,94,0.25); margin-bottom:14px;">
              <form id="form-aplicar-plan-ficha" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
                <small><strong>Aplicar plantilla:</strong></small>
                <select id="ficha-sel-plan" required style="min-width:200px;">
                  <option value="">Elegir plantilla de ${esc(moduloRutinaActivo)}...</option>
                  ${plantillasModulo.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join('')}
                </select>
                <label style="display:flex; align-items:center; gap:5px; font-size:0.86rem; cursor:pointer;">
                  <input id="ficha-reemplazar-plan" type="checkbox" checked />
                  Reemplazar actual
                </label>
                <button type="submit" id="btn-aplicar-plan-ficha" class="secondary">⚡ Aplicar</button>
              </form>
            </div>
          ` : ''}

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

      const formAplicarPlan = document.getElementById('form-aplicar-plan-ficha');
      if (formAplicarPlan) {
        formAplicarPlan.onsubmit = async (e) => {
          e.preventDefault();
          const planId = document.getElementById('ficha-sel-plan').value;
          const reemplazar = document.getElementById('ficha-reemplazar-plan').checked;
          if (!planId) return;

          const btn = document.getElementById('btn-aplicar-plan-ficha');
          btn.disabled = true;
          const ok = await clonarPlantillaAAlumno(planId, a.id, reemplazar);
          btn.disabled = false;

          if (ok) {
            await cargarRutinasAlumno(a.id);
            renderFicha();
          }
        };
      }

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
    await Promise.all([cargarCatalogo(), cargarPlantillas()]);
  }
  await cargarMisAlumnos();
}
