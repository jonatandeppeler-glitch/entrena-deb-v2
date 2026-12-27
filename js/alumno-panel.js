import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const VENTANA_EDICION_MS = 5 * 60 * 1000; // 5 minutos

function calcular1RM(peso, reps) {
  const p = Number(peso);
  const r = Number(reps);
  if (!p || p <= 0 || !r || r <= 0 || r > 10) return null;
  if (r === 1) return Math.round(p * 10) / 10;
  return Math.round(p * (1 + r / 30) * 10) / 10;
}

function esHoy(fechaIso) {
  if (!fechaIso) return false;
  const d = new Date(fechaIso);
  const hoy = new Date();
  return (
    d.getFullYear() === hoy.getFullYear() &&
    d.getMonth() === hoy.getMonth() &&
    d.getDate() === hoy.getDate()
  );
}

function hoyISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function msRestantesEdicion(fechaIso) {
  if (!fechaIso) return 0;
  const diff = Date.now() - new Date(fechaIso).getTime();
  return Math.max(0, VENTANA_EDICION_MS - diff);
}

function parsearTiempoASegundos(valor) {
  const txt = String(valor ?? '').trim();
  if (!txt) return null;
  if (txt.includes(':')) {
    const partes = txt.split(':');
    if (partes.length !== 2) return NaN;
    const min = parseInt(partes[0], 10);
    const seg = parseInt(partes[1], 10);
    if (Number.isNaN(min) || Number.isNaN(seg) || min < 0 || seg < 0 || seg >= 60) return NaN;
    return min * 60 + seg;
  }
  const seg = parseInt(txt, 10);
  if (Number.isNaN(seg) || seg < 0) return NaN;
  return seg;
}

function formatearSegundos(seg) {
  if (seg == null || Number.isNaN(Number(seg))) return '';
  const total = Math.max(0, Math.round(Number(seg)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatearFechaCorta(fechaIso) {
  if (!fechaIso) return '';
  // Si viene como YYYY-MM-DD evitar desfasaje de zona horaria
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(fechaIso))) {
    const [y, m, d] = String(fechaIso).split('-');
    return `${d}/${m}/${y}`;
  }
  return new Date(fechaIso).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

function resumenMarcaHibrido(reg) {
  if (!reg) return '';
  const partes = [];
  if (reg.tiempo_segundos != null) partes.push(`⏱ ${formatearSegundos(reg.tiempo_segundos)}`);
  if (reg.distancia_metros != null) partes.push(`${reg.distancia_metros} m`);
  if (reg.repeticiones != null) partes.push(`${reg.repeticiones} reps`);
  return partes.join(' · ') || 'Completado';
}

function obtenerDiasOrdenados(lista) {
  const mapa = new Map();
  lista.forEach(item => {
    const clave = item.dia || 'Día 1';
    if (!mapa.has(clave)) {
      mapa.set(clave, { dia: clave, dia_num: item.dia_num ?? 0 });
    }
  });
  return Array.from(mapa.values()).sort((a, b) => a.dia_num - b.dia_num);
}

function calcularHoyToca(dias, ultimaSesion) {
  if (dias.length === 0) return null;
  if (!ultimaSesion) return dias[0].dia;
  const idxUltimo = dias.findIndex(d => d.dia === ultimaSesion.dia);
  const idxSiguiente = idxUltimo >= 0 ? (idxUltimo + 1) % dias.length : 0;
  return dias[idxSiguiente].dia;
}

export async function renderAlumnoPanel(container, perfilAlumno, onLogout) {
  let config = {};

  // Estado Fuerza
  let rutinasFuerza = [];
  let historialFuerza = [];
  let ultimaSesionFuerza = null;
  let diaHoyTocaFuerza = null;
  let diaActivoFuerza = null;
  let editandoFuerzaId = null;

  // Estado Híbrido
  let rutinasHibrido = [];
  let historialHibrido = [];
  let ultimaSesionHibrido = null;
  let diaHoyTocaHibrido = null;
  let diaActivoHibrido = null;
  let editandoHibridoId = null;

  // Estado Gamificación
  let sesionesHistorial = [];
  let catalogoTrofeos = [];
  let trofeosDesbloqueados = [];

  // Estado Mediciones y Salud
  let consentimientoSalud = null;
  let historialMediciones = [];

  // Cronómetros activos por rutinaId
  const cronometros = new Map();

  let tabActiva = 'fuerza';

  function detenerCronometro(id) {
    const c = cronometros.get(id);
    if (!c) return;
    if (c.intervalId) {
      clearInterval(c.intervalId);
      c.intervalId = null;
    }
    if (c.inicioMs != null) {
      c.acumuladoMs += Date.now() - c.inicioMs;
      c.inicioMs = null;
    }
  }

  function limpiarTodosCronometros() {
    cronometros.forEach((c) => {
      if (c.intervalId) clearInterval(c.intervalId);
    });
    cronometros.clear();
  }

  container.innerHTML = `
    <div class="card row" style="justify-content:space-between; align-items:center;">
      <div>
        <h2 style="margin:0;">entrena.deb v2 — Portal del Alumno</h2>
        <small>Hola, <strong>${esc(perfilAlumno.nombre)}</strong> (${esc(perfilAlumno.email)})</small>
      </div>
      <button id="btn-salir" class="secondary">Cerrar sesión</button>
    </div>

    <div id="alumno-nav" class="row" style="margin-bottom:14px; gap:8px; flex-wrap:wrap;"></div>
    <div id="alumno-feedback"></div>
    <div id="alumno-contenido">Cargando tu plan...</div>
  `;

  document.getElementById('btn-salir').onclick = () => {
    limpiarTodosCronometros();
    onLogout();
  };

  const feedback = (texto, esError = false) => {
    const el = document.getElementById('alumno-feedback');
    el.innerHTML = texto ? `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>` : '';
  };

  function calcularEstadisticasAlumno() {
    const totalSesiones = sesionesHistorial.length;

    const diasSet = new Set();
    sesionesHistorial.forEach(s => {
      if (s.creado_en) diasSet.add(new Date(s.creado_en).toISOString().slice(0, 10));
    });
    historialFuerza.forEach(r => {
      if (r.creado_en) diasSet.add(new Date(r.creado_en).toISOString().slice(0, 10));
    });
    historialHibrido.forEach(r => {
      if (r.creado_en) diasSet.add(new Date(r.creado_en).toISOString().slice(0, 10));
    });

    const max1RM = historialFuerza.reduce((max, r) => {
      const val = Number(r.rm_estimado) || 0;
      return val > max ? val : max;
    }, 0);

    return {
      totalSesiones,
      diasDistintos: diasSet.size,
      max1RM,
      marcasHibrido: historialHibrido.length
    };
  }

  async function evaluarYDesbloquearTrofeos() {
    if (!config.switch_gamificacion || catalogoTrofeos.length === 0) return [];

    const stats = calcularEstadisticasAlumno();
    const yaDesbloqueados = new Set(trofeosDesbloqueados.map(t => t.trofeo_id));

    const cumpleCodigo = {
      primera_sesion: stats.totalSesiones >= 1,
      cinco_sesiones: stats.totalSesiones >= 5,
      diez_sesiones: stats.totalSesiones >= 10,
      tres_dias: stats.diasDistintos >= 3,
      primer_pr_ancla: stats.max1RM > 0,
      club_60: stats.max1RM >= 60,
      club_100: stats.max1RM >= 100,
      primer_hibrido: stats.marcasHibrido >= 1
    };

    const nuevos = catalogoTrofeos.filter(
      t => !yaDesbloqueados.has(t.id) && cumpleCodigo[t.codigo]
    );

    if (nuevos.length === 0) return [];

    const rows = nuevos.map(t => ({
      alumno_id: perfilAlumno.id,
      trofeo_id: t.id
    }));

    const { data, error } = await supabase
      .from('trofeos_alumnos')
      .upsert(rows, { onConflict: 'alumno_id,trofeo_id', ignoreDuplicates: true })
      .select();

    if (!error && data && data.length > 0) {
      trofeosDesbloqueados = [...trofeosDesbloqueados, ...data];
      return nuevos;
    }
    return [];
  }

  async function cargarDatos() {
    // 1. Configuración y módulos
    const { data: cfg, error: errCfg } = await supabase
      .from('alumnos_config')
      .select('*, sede:sede_id(nombre)')
      .eq('alumno_id', perfilAlumno.id)
      .maybeSingle();

    if (errCfg) {
      feedback(`Error al cargar tu configuración: ${errCfg.message}`, true);
      return;
    }
    config = cfg || {};

    // 2. Rutinas activas (Fuerza + Híbrido)
    const { data: rutinas, error: errRut } = await supabase
      .from('rutinas_asignadas')
      .select('*, catalogo:ejercicio_id(video_url, url_media, es_ancla, grupo_muscular)')
      .eq('alumno_id', perfilAlumno.id)
      .in('modulo', ['fuerza', 'hibrido'])
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true });

    if (errRut) {
      feedback(`Error al cargar rutinas: ${errRut.message}`, true);
      rutinasFuerza = [];
      rutinasHibrido = [];
    } else {
      const todas = rutinas || [];
      rutinasFuerza = todas.filter(r => r.modulo === 'fuerza');
      rutinasHibrido = todas.filter(r => r.modulo === 'hibrido');
    }

    // 3. Historial de Fuerza
    const { data: regsF, error: errRegsF } = await supabase
      .from('registro_fuerza')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    historialFuerza = errRegsF ? [] : (regsF || []);

    // 4. Historial de Híbrido
    const { data: regsH, error: errRegsH } = await supabase
      .from('registro_hibrido')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    historialHibrido = errRegsH ? [] : (regsH || []);

    // 5. Historial de sesiones
    const { data: sesiones } = await supabase
      .from('registro_sesiones')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    sesionesHistorial = sesiones || [];
    ultimaSesionFuerza = sesionesHistorial.find(s => s.modulo === 'fuerza') || null;
    ultimaSesionHibrido = sesionesHistorial.find(s => s.modulo === 'hibrido') || null;

    // 6. Gamificación
    if (config.switch_gamificacion) {
      const [{ data: catT }, { data: misT }] = await Promise.all([
        supabase.from('catalogo_trofeos').select('*').order('creado_en', { ascending: true }),
        supabase.from('trofeos_alumnos').select('*').eq('alumno_id', perfilAlumno.id)
      ]);
      catalogoTrofeos = catT || [];
      trofeosDesbloqueados = misT || [];
      await evaluarYDesbloquearTrofeos();
    }

    // 7. Consentimiento de Salud y Mediciones
    if (config.switch_mediciones) {
      const [{ data: cons }, { data: meds }] = await Promise.all([
        supabase
          .from('consentimientos_salud')
          .select('*')
          .eq('alumno_id', perfilAlumno.id)
          .maybeSingle(),
        supabase
          .from('mediciones')
          .select('*')
          .eq('alumno_id', perfilAlumno.id)
          .order('fecha', { ascending: false })
          .order('creado_en', { ascending: false })
          .limit(50)
      ]);
      consentimientoSalud = cons || null;
      historialMediciones = meds || [];
    }

    // Días Fuerza
    const diasF = obtenerDiasOrdenados(rutinasFuerza);
    diaHoyTocaFuerza = calcularHoyToca(diasF, ultimaSesionFuerza);
    if (!diaActivoFuerza || !diasF.some(d => d.dia === diaActivoFuerza)) {
      diaActivoFuerza = diaHoyTocaFuerza;
    }

    // Días Híbrido
    const diasH = obtenerDiasOrdenados(rutinasHibrido);
    diaHoyTocaHibrido = calcularHoyToca(diasH, ultimaSesionHibrido);
    if (!diaActivoHibrido || !diasH.some(d => d.dia === diaActivoHibrido)) {
      diaActivoHibrido = diaHoyTocaHibrido;
    }
  }

  function renderNav() {
    const cantTrofeos = trofeosDesbloqueados.length;
    const tabs = [
      config.switch_fuerza && { key: 'fuerza', label: 'Fuerza' },
      config.switch_hibrido && { key: 'hibrido', label: 'Híbrido' },
      config.switch_actividad_extra && { key: 'actividad_extra', label: 'Actividad Extra' },
      config.switch_nutricion && { key: 'nutricion', label: 'Nutrición' },
      config.switch_mediciones && { key: 'mediciones', label: 'Mediciones' },
      config.switch_gamificacion && { key: 'gamificacion', label: `Trofeos (${cantTrofeos})` }
    ].filter(Boolean);

    if (tabs.length > 0 && !tabs.some(t => t.key === tabActiva)) {
      tabActiva = tabs[0].key;
    }

    const navEl = document.getElementById('alumno-nav');
    navEl.innerHTML = tabs.map(t => `
      <button type="button" data-tab-alumno="${esc(t.key)}" class="${tabActiva === t.key ? '' : 'secondary'}">
        ${esc(t.label)}
      </button>
    `).join('');

    navEl.querySelectorAll('[data-tab-alumno]').forEach(btn => {
      btn.onclick = () => {
        limpiarTodosCronometros();
        tabActiva = btn.dataset.tabAlumno;
        editandoFuerzaId = null;
        editandoHibridoId = null;
        feedback('');
        renderNav();
        renderContenido();
      };
    });
  }

  function renderContenido() {
    const cont = document.getElementById('alumno-contenido');

    if (tabActiva === 'fuerza') {
      renderModuloFuerza(cont);
      return;
    }

    if (tabActiva === 'hibrido') {
      renderModuloHibrido(cont);
      return;
    }

    if (tabActiva === 'mediciones') {
      renderModuloMediciones(cont);
      return;
    }

    if (tabActiva === 'gamificacion') {
      renderModuloGamificacion(cont);
      return;
    }

    cont.innerHTML = `
      <div class="card">
        <h3 style="margin-top:0;">Módulo en construcción</h3>
        <p style="opacity:0.75;">Esta sección va a estar disponible muy pronto.</p>
      </div>
    `;
  }

  // ==================== MÓDULO MEDICIONES Y SALUD ====================
  function renderModuloMediciones(cont) {
    const firmado = !!consentimientoSalud?.acepto_terminos;

    cont.innerHTML = `
      <!-- 1. CONSENTIMIENTO DE SALUD -->
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h3 style="margin:0;">Declaración y Consentimiento de Salud</h3>
          <span class="badge">${firmado ? `✓ Firmado (${esc(formatearFechaCorta(consentimientoSalud.firmado_en))})` : '⚠ Pendiente'}</span>
        </div>

        <form id="form-consentimiento-salud">
          <div class="row" style="gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="sal-lesiones" type="text" maxlength="250" value="${esc(consentimientoSalud?.lesiones_patologias || '')}" placeholder="Lesiones, cirugías o patologías (opcional)" style="flex:1; min-width:220px;" />
            <input id="sal-medicacion" type="text" maxlength="250" value="${esc(consentimientoSalud?.medicacion || '')}" placeholder="Medicación habitual (opcional)" style="flex:1; min-width:220px;" />
          </div>

          <div class="row" style="gap:16px; flex-wrap:wrap; align-items:center; margin-bottom:12px; font-size:0.92rem;">
            <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
              <input id="sal-apto" type="checkbox" ${consentimientoSalud?.apto_medico_vigente ? 'checked' : ''} />
              Cuento con apto médico vigente
            </label>
            <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
              <input id="sal-acepto" type="checkbox" ${firmado ? 'checked' : ''} required />
              Declaro que los datos son verídicos y acepto el consentimiento informado para entrenar
            </label>
          </div>

          <button type="submit" id="btn-guardar-salud">${firmado ? 'Actualizar declaración' : '✓ Firmar consentimiento'}</button>
        </form>
      </div>

      <!-- 2. NUEVA MEDICIÓN -->
      <div class="card">
        <h3 style="margin-top:0;">Registrar Medición</h3>
        <form id="form-nueva-medicion">
          <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            <input id="med-fecha" type="date" value="${hoyISO()}" required style="width:155px;" />
            <input id="med-peso" type="number" step="0.1" min="20" max="300" placeholder="Peso (kg)" required style="width:120px;" />
            <input id="med-cintura" type="number" step="0.1" min="30" max="200" placeholder="Cintura (cm)" style="width:125px;" />
            <input id="med-cadera" type="number" step="0.1" min="30" max="200" placeholder="Cadera (cm)" style="width:125px;" />
            <input id="med-brazo" type="number" step="0.1" min="15" max="80" placeholder="Brazo (cm)" style="width:120px;" />
            <input id="med-muslo" type="number" step="0.1" min="25" max="120" placeholder="Muslo (cm)" style="width:120px;" />
            <input id="med-pecho" type="number" step="0.1" min="40" max="200" placeholder="Pecho (cm)" style="width:120px;" />
          </div>
          <div class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
            <input id="med-obs" type="text" maxlength="250" placeholder="Observaciones (ej: en ayunas, mañana...)" style="flex:1; min-width:200px;" />
            <button type="submit" id="btn-guardar-medicion">+ Guardar medición</button>
          </div>
        </form>
      </div>

      <!-- 3. HISTORIAL DE MEDICIONES -->
      <div class="card">
        <h3 style="margin-top:0;">Historial de Mediciones</h3>
        ${historialMediciones.length === 0 ? `
          <p style="opacity:0.75; margin:0;">Todavía no tenés mediciones registradas.</p>
        ` : `
          <div style="display:flex; flex-direction:column; gap:10px;">
            ${historialMediciones.map((m, idx) => {
              const anterior = historialMediciones[idx + 1];
              let deltaHtml = '';
              if (anterior && m.peso_kg != null && anterior.peso_kg != null) {
                const diff = Math.round((Number(m.peso_kg) - Number(anterior.peso_kg)) * 10) / 10;
                const signo = diff > 0 ? '+' : '';
                deltaHtml = `<small style="margin-left:6px; opacity:0.8;">(${signo}${diff} kg)</small>`;
              }

              const perims = m.perimetros && typeof m.perimetros === 'object'
                ? Object.entries(m.perimetros)
                    .filter(([, v]) => v != null && v !== '')
                    .map(([k, v]) => `${k}: ${v} cm`)
                : [];

              return `
                <div style="padding:10px; border-radius:6px; background:rgba(255,255,255,0.04);">
                  <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div>
                      <strong>${esc(formatearFechaCorta(m.fecha))}</strong>
                      ${m.peso_kg != null ? ` · <span class="badge">${esc(m.peso_kg)} kg</span>${deltaHtml}` : ''}
                      ${m.masa_grasa_estimada != null ? ` · <span class="badge">Grasa: ${esc(m.masa_grasa_estimada)}%</span>` : ''}
                      ${m.masa_muscular_estimada != null ? ` · <span class="badge">Músculo: ${esc(m.masa_muscular_estimada)} kg</span>` : ''}
                    </div>
                    <small style="opacity:0.65;">Cargado por: ${esc(m.rol_registrador || 'alumno')}</small>
                  </div>
                  ${perims.length > 0 ? `<div style="margin-top:6px; font-size:0.88rem; opacity:0.85;">Perímetros: ${esc(perims.join(' · '))}</div>` : ''}
                  ${m.observaciones ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(m.observaciones)}</small>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    // Guardar consentimiento
    const formSalud = document.getElementById('form-consentimiento-salud');
    if (formSalud) {
      formSalud.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-salud');
        const acepto = document.getElementById('sal-acepto').checked;
        if (!acepto) {
          return feedback('Tenés que aceptar el consentimiento informado para guardarlo.', true);
        }

        const payload = {
          alumno_id: perfilAlumno.id,
          acepto_terminos: true,
          apto_medico_vigente: document.getElementById('sal-apto').checked,
          lesiones_patologias: document.getElementById('sal-lesiones').value.trim() || null,
          medicacion: document.getElementById('sal-medicacion').value.trim() || null,
          actualizado_en: new Date().toISOString()
        };

        btn.disabled = true;
        const { error } = await supabase
          .from('consentimientos_salud')
          .upsert(payload, { onConflict: 'alumno_id' });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar consentimiento: ${error.message}`, true);

        await cargarDatos();
        feedback('Consentimiento de salud guardado correctamente.');
        renderModuloMediciones(cont);
      };
    }

    // Guardar nueva medición
    const formMed = document.getElementById('form-nueva-medicion');
    if (formMed) {
      formMed.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-medicion');
        const fecha = document.getElementById('med-fecha').value;
        const peso = Number(document.getElementById('med-peso').value);
        const obs = document.getElementById('med-obs').value.trim() || null;

        const perimetros = {};
        const camposPerim = [
          ['Cintura', 'med-cintura'],
          ['Cadera', 'med-cadera'],
          ['Brazo', 'med-brazo'],
          ['Muslo', 'med-muslo'],
          ['Pecho', 'med-pecho']
        ];
        camposPerim.forEach(([label, id]) => {
          const val = document.getElementById(id).value.trim();
          if (val !== '') perimetros[label] = Number(val);
        });

        btn.disabled = true;
        const { error } = await supabase
          .from('mediciones')
          .insert({
            alumno_id: perfilAlumno.id,
            registrado_por_id: perfilAlumno.id,
            rol_registrador: 'alumno',
            fecha,
            peso_kg: peso,
            perimetros: Object.keys(perimetros).length > 0 ? perimetros : null,
            observaciones: obs
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar medición: ${error.message}`, true);

        await cargarDatos();
        feedback('Medición registrada correctamente.');
        renderModuloMediciones(cont);
      };
    }
  }

  // ==================== MÓDULO GAMIFICACIÓN / TROFEOS ====================
  function renderModuloGamificacion(cont) {
    const stats = calcularEstadisticasAlumno();
    const mapaDesbloqueados = new Map(trofeosDesbloqueados.map(t => [t.trofeo_id, t]));
    const total = catalogoTrofeos.length;
    const ganados = catalogoTrofeos.filter(t => mapaDesbloqueados.has(t.id)).length;
    const porcentaje = total > 0 ? Math.round((ganados / total) * 100) : 0;

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div>
            <h3 style="margin:0 0 4px 0;">Vitrina de Trofeos</h3>
            <small style="opacity:0.8;">Desbloqueados: <strong>${ganados} de ${total}</strong> (${porcentaje}%)</small>
          </div>
          <div class="row" style="gap:8px; flex-wrap:wrap;">
            <span class="badge">Sesiones: ${stats.totalSesiones}</span>
            <span class="badge">Días activos: ${stats.diasDistintos}</span>
            ${stats.max1RM > 0 ? `<span class="badge">Mejor 1RM: ${stats.max1RM} kg</span>` : ''}
          </div>
        </div>

        <div style="margin-top:12px; height:10px; border-radius:999px; background:rgba(255,255,255,0.08); overflow:hidden;">
          <div style="width:${porcentaje}%; height:100%; background:#22c55e; transition:width 0.3s ease;"></div>
        </div>
      </div>

      ${total === 0 ? `
        <div class="card">
          <p style="opacity:0.75; margin:0;">Todavía no hay trofeos cargados en el catálogo.</p>
        </div>
      ` : `
        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:12px;">
          ${catalogoTrofeos.map(t => {
            const logro = mapaDesbloqueados.get(t.id);
            const desbloqueado = !!logro;
            const icono = t.url_trofeo || '🏆';

            return `
              <div class="card" style="margin:0; opacity:${desbloqueado ? '1' : '0.55'}; border:${desbloqueado ? '1px solid rgba(34,197,94,0.5)' : '1px solid rgba(255,255,255,0.08)'};">
                <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:8px;">
                  <span style="font-size:1.8rem;">${esc(icono)}</span>
                  <span class="badge">${desbloqueado ? '✓ Desbloqueado' : '🔒 Bloqueado'}</span>
                </div>
                <h4 style="margin:0 0 4px 0;">${esc(t.nombre)}</h4>
                <p style="margin:0 0 8px 0; font-size:0.88rem; opacity:0.85;">${esc(t.descripcion || '')}</p>
                ${desbloqueado
                  ? `<small style="opacity:0.7;">Obtenido el ${esc(formatearFechaCorta(logro.desbloqueado_en))}</small>`
                  : `<small style="opacity:0.6;">Seguí entrenando para destrabarlo</small>`
                }
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  }

  // ==================== MÓDULO FUERZA ====================
  function renderModuloFuerza(cont) {
    const dias = obtenerDiasOrdenados(rutinasFuerza);

    if (dias.length === 0) {
      cont.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0;">Módulo de Fuerza</h3>
          <p style="opacity:0.75;">Todavía no tenés ejercicios asignados. Pedile a tu instructor que cargue tu rutina.</p>
        </div>
      `;
      return;
    }

    const itemsDia = rutinasFuerza.filter(r => (r.dia || 'Día 1') === diaActivoFuerza);
    const diaObj = dias.find(d => d.dia === diaActivoFuerza) || { dia: diaActivoFuerza, dia_num: 1 };

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="badge">Hoy toca: ${esc(diaHoyTocaFuerza)}</span>
            ${ultimaSesionFuerza ? `<small style="margin-left:8px; opacity:0.75;">Última sesión: ${esc(ultimaSesionFuerza.dia)}</small>` : ''}
          </div>
          ${config.sede?.nombre ? `<small style="opacity:0.75;">Sede: ${esc(config.sede.nombre)}</small>` : ''}
        </div>

        <div class="row" style="gap:8px; flex-wrap:wrap;">
          ${dias.map(d => `
            <button type="button" data-select-dia-f="${esc(d.dia)}" class="${d.dia === diaActivoFuerza ? '' : 'secondary'}">
              ${esc(d.dia)}${d.dia === diaHoyTocaFuerza ? ' ★' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      ${itemsDia.map(item => {
        const video = item.catalogo?.video_url || item.catalogo?.url_media || '';
        const esAncla = !!item.catalogo?.es_ancla;

        const regsEj = historialFuerza.filter(
          r => r.rutina_id === item.id || (r.ejercicio || '').toLowerCase() === (item.ejercicio || '').toLowerCase()
        );
        const registroHoy = regsEj.find(r => esHoy(r.creado_en));
        const ultimaAnterior = regsEj.find(r => !esHoy(r.creado_en));

        const msRestantes = registroHoy ? msRestantesEdicion(registroHoy.creado_en) : 0;
        const puedeEditar = !!registroHoy && msRestantes > 0;
        const estaEditando = !!registroHoy && editandoFuerzaId === registroHoy.id && puedeEditar;
        const minRestantes = Math.ceil(msRestantes / 60000);

        let bloqueCargaHtml = '';

        if (!registroHoy) {
          bloqueCargaHtml = `
            <form class="form-serie-fuerza row" data-rutina-id="${esc(item.id)}" data-ejercicio="${esc(item.ejercicio)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="peso_kg" type="number" step="0.5" min="0" placeholder="Peso (kg)" required style="width:110px;" />
              <input name="reps" type="number" step="1" min="1" max="100" placeholder="Reps" required style="width:90px;" />
              <button type="submit">+ Guardar Top Set</button>
            </form>
          `;
        } else if (estaEditando) {
          bloqueCargaHtml = `
            <form class="form-editar-fuerza row" data-registro-id="${esc(registroHoy.id)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="peso_kg" type="number" step="0.5" min="0" value="${esc(registroHoy.peso_kg)}" required style="width:110px;" />
              <input name="reps" type="number" step="1" min="1" max="100" value="${esc(registroHoy.reps)}" required style="width:90px;" />
              <button type="submit">Guardar cambios</button>
              <button type="button" class="secondary btn-cancelar-edicion-f">Cancelar</button>
            </form>
          `;
        } else {
          bloqueCargaHtml = `
            <div class="row" style="margin-top:12px; gap:10px; align-items:center; flex-wrap:wrap;">
              <span class="badge">
                ✓ Registrado hoy: ${esc(registroHoy.peso_kg)} kg × ${esc(registroHoy.reps)} reps${registroHoy.rm_estimado ? ` (1RM: ${esc(registroHoy.rm_estimado)})` : ''}
              </span>
              ${puedeEditar
                ? `<button type="button" class="secondary btn-editar-fuerza" data-registro-id="${esc(registroHoy.id)}">Editar (${minRestantes} min)</button>`
                : `<small style="opacity:0.65;">Bloqueado hasta mañana</small>`
              }
            </div>
          `;
        }

        return `
          <div class="card" style="margin-bottom:12px;">
            <div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
              <div>
                <h4 style="margin:0 0 4px 0;">
                  ${esc(item.ejercicio)}
                  ${esAncla ? '<span class="badge" style="margin-left:6px;">★ Ancla</span>' : ''}
                </h4>
                <div class="row" style="gap:10px; flex-wrap:wrap; font-size:0.9rem; opacity:0.85;">
                  ${item.series ? `<span><strong>Series:</strong> ${esc(item.series)}</span>` : ''}
                  ${item.objetivo ? `<span><strong>Reps:</strong> ${esc(item.objetivo)}</span>` : ''}
                  ${item.intensidad ? `<span><strong>RIR/Carga:</strong> ${esc(item.intensidad)}</span>` : ''}
                </div>
                ${item.notas ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(item.notas)}</small>` : ''}
              </div>
              ${video ? `
                <a href="${esc(video)}" target="_blank" rel="noopener noreferrer">
                  <button type="button" class="secondary">Ver técnica</button>
                </a>
              ` : ''}
            </div>

            ${ultimaAnterior ? `
              <div style="margin-top:10px; padding:8px 10px; border-radius:6px; background:rgba(255,255,255,0.04); font-size:0.88rem;">
                <strong>Última sesión:</strong> ${esc(ultimaAnterior.peso_kg)} kg × ${esc(ultimaAnterior.reps)} reps
                ${ultimaAnterior.rm_estimado ? ` · <span class="badge">1RM est: ${esc(ultimaAnterior.rm_estimado)} kg</span>` : ''}
              </div>
            ` : ''}

            ${bloqueCargaHtml}
          </div>
        `;
      }).join('')}

      <div class="card">
        <h4 style="margin-top:0;">Finalizar ${esc(diaActivoFuerza)}</h4>
        <form id="form-cerrar-sesion-f" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="ses-rpe-f" required style="min-width:160px;">
            <option value="">RPE de la sesión (1-10)...</option>
            ${[1,2,3,4,5,6,7,8,9,10].map(n => `<option value="${n}">RPE ${n}</option>`).join('')}
          </select>
          <input id="ses-notas-f" type="text" maxlength="250" placeholder="Notas opcionales (cómo te sentiste, molestias...)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion-f">✓ Finalizar sesión</button>
        </form>
      </div>
    `;

    cont.querySelectorAll('[data-select-dia-f]').forEach(btn => {
      btn.onclick = () => {
        diaActivoFuerza = btn.dataset.selectDiaF;
        editandoFuerzaId = null;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.form-serie-fuerza').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = form.querySelector('button[type="submit"]');
        const peso = Number(form.elements.peso_kg.value);
        const reps = parseInt(form.elements.reps.value, 10);
        const rm = calcular1RM(peso, reps);

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_fuerza')
          .insert({
            alumno_id: perfilAlumno.id,
            rutina_id: form.dataset.rutinaId,
            dia: diaActivoFuerza,
            ejercicio: form.dataset.ejercicio,
            peso_kg: peso,
            reps,
            rm_estimado: rm
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar: ${error.message}`, true);

        await cargarDatos();
        renderNav();
        feedback('Top Set guardado. Tenés 5 minutos si necesitás corregirlo.');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.btn-editar-fuerza').forEach(btn => {
      btn.onclick = () => {
        editandoFuerzaId = btn.dataset.registroId;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.btn-cancelar-edicion-f').forEach(btn => {
      btn.onclick = () => {
        editandoFuerzaId = null;
        renderModuloFuerza(cont);
      };
    });

    cont.querySelectorAll('.form-editar-fuerza').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const regId = form.dataset.registroId;
        const regActual = historialFuerza.find(r => r.id === regId);

        if (!regActual || msRestantesEdicion(regActual.creado_en) <= 0) {
          editandoFuerzaId = null;
          feedback('Se venció la ventana de 5 minutos para editar este registro.', true);
          renderModuloFuerza(cont);
          return;
        }

        const btn = form.querySelector('button[type="submit"]');
        const peso = Number(form.elements.peso_kg.value);
        const reps = parseInt(form.elements.reps.value, 10);
        const rm = calcular1RM(peso, reps);

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_fuerza')
          .update({ peso_kg: peso, reps, rm_estimado: rm })
          .eq('id', regId);
        btn.disabled = false;

        if (error) return feedback(`Error al actualizar: ${error.message}`, true);

        editandoFuerzaId = null;
        await cargarDatos();
        renderNav();
        feedback('Registro actualizado correctamente.');
        renderModuloFuerza(cont);
      };
    });

    const formCerrar = document.getElementById('form-cerrar-sesion-f');
    if (formCerrar) {
      formCerrar.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-cerrar-sesion-f');
        const rpe = parseInt(document.getElementById('ses-rpe-f').value, 10);
        const notas = document.getElementById('ses-notas-f').value.trim() || null;

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_sesiones')
          .insert({
            alumno_id: perfilAlumno.id,
            modulo: 'fuerza',
            dia: diaObj.dia,
            dia_num: diaObj.dia_num,
            rpe,
            notas
          });
        btn.disabled = false;

        if (error) return feedback(`Error al finalizar sesión: ${error.message}`, true);

        editandoFuerzaId = null;
        await cargarDatos();
        renderNav();
        diaActivoFuerza = diaHoyTocaFuerza;
        feedback(`¡Sesión de Fuerza completada! Próxima: ${diaHoyTocaFuerza}.`);
        renderModuloFuerza(cont);
      };
    }
  }

  // ==================== MÓDULO HÍBRIDO ====================
  function renderModuloHibrido(cont) {
    limpiarTodosCronometros();
    const dias = obtenerDiasOrdenados(rutinasHibrido);

    if (dias.length === 0) {
      cont.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0;">Módulo Híbrido</h3>
          <p style="opacity:0.75;">Todavía no tenés bloques híbridos asignados. Pedile a tu instructor que cargue tu rutina.</p>
        </div>
      `;
      return;
    }

    const itemsDia = rutinasHibrido.filter(r => (r.dia || 'Día 1') === diaActivoHibrido);
    const diaObj = dias.find(d => d.dia === diaActivoHibrido) || { dia: diaActivoHibrido, dia_num: 1 };

    cont.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="badge">Hoy toca: ${esc(diaHoyTocaHibrido)}</span>
            ${ultimaSesionHibrido ? `<small style="margin-left:8px; opacity:0.75;">Última sesión: ${esc(ultimaSesionHibrido.dia)}</small>` : ''}
          </div>
          ${config.sede?.nombre ? `<small style="opacity:0.75;">Sede: ${esc(config.sede.nombre)}</small>` : ''}
        </div>

        <div class="row" style="gap:8px; flex-wrap:wrap;">
          ${dias.map(d => `
            <button type="button" data-select-dia-h="${esc(d.dia)}" class="${d.dia === diaActivoHibrido ? '' : 'secondary'}">
              ${esc(d.dia)}${d.dia === diaHoyTocaHibrido ? ' ★' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      ${itemsDia.map(item => {
        const video = item.catalogo?.video_url || item.catalogo?.url_media || '';

        const regsBloque = historialHibrido.filter(
          r => r.rutina_id === item.id || (r.ejercicio || '').toLowerCase() === (item.ejercicio || '').toLowerCase()
        );
        const registroHoy = regsBloque.find(r => esHoy(r.creado_en));
        const ultimaAnterior = regsBloque.find(r => !esHoy(r.creado_en));

        const msRestantes = registroHoy ? msRestantesEdicion(registroHoy.creado_en) : 0;
        const puedeEditar = !!registroHoy && msRestantes > 0;
        const estaEditando = !!registroHoy && editandoHibridoId === registroHoy.id && puedeEditar;
        const minRestantes = Math.ceil(msRestantes / 60000);

        let bloqueCargaHtml = '';

        if (!registroHoy) {
          bloqueCargaHtml = `
            <form class="form-hibrido row" data-rutina-id="${esc(item.id)}" data-ejercicio-id="${esc(item.ejercicio_id || '')}" data-ejercicio="${esc(item.ejercicio)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <button type="button" class="secondary btn-crono-toggle" data-crono-id="${esc(item.id)}">⏱ Iniciar</button>
              <button type="button" class="secondary btn-crono-reset" data-crono-id="${esc(item.id)}" title="Reiniciar cronómetro">↺</button>
              <input name="tiempo" type="text" maxlength="10" placeholder="Tiempo (0:00)" style="width:120px;" />
              <input name="distancia_metros" type="number" step="1" min="0" placeholder="Metros" style="width:100px;" />
              <input name="repeticiones" type="number" step="1" min="0" placeholder="Reps / Rondas" style="width:120px;" />
              <button type="submit">+ Guardar marca</button>
            </form>
          `;
        } else if (estaEditando) {
          bloqueCargaHtml = `
            <form class="form-editar-hibrido row" data-registro-id="${esc(registroHoy.id)}" style="margin-top:12px; gap:8px; flex-wrap:wrap; align-items:center;">
              <input name="tiempo" type="text" maxlength="10" value="${esc(formatearSegundos(registroHoy.tiempo_segundos))}" placeholder="Tiempo (mm:ss)" style="width:120px;" />
              <input name="distancia_metros" type="number" step="1" min="0" value="${esc(registroHoy.distancia_metros ?? '')}" placeholder="Metros" style="width:100px;" />
              <input name="repeticiones" type="number" step="1" min="0" value="${esc(registroHoy.repeticiones ?? '')}" placeholder="Reps / Rondas" style="width:120px;" />
              <button type="submit">Guardar cambios</button>
              <button type="button" class="secondary btn-cancelar-edicion-h">Cancelar</button>
            </form>
          `;
        } else {
          bloqueCargaHtml = `
            <div class="row" style="margin-top:12px; gap:10px; align-items:center; flex-wrap:wrap;">
              <span class="badge">✓ Registrado hoy: ${esc(resumenMarcaHibrido(registroHoy))}</span>
              ${puedeEditar
                ? `<button type="button" class="secondary btn-editar-hibrido" data-registro-id="${esc(registroHoy.id)}">Editar (${minRestantes} min)</button>`
                : `<small style="opacity:0.65;">Bloqueado hasta mañana</small>`
              }
            </div>
          `;
        }

        return `
          <div class="card" style="margin-bottom:12px;">
            <div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
              <div>
                <h4 style="margin:0 0 4px 0;">${esc(item.ejercicio)}</h4>
                <div class="row" style="gap:10px; flex-wrap:wrap; font-size:0.9rem; opacity:0.85;">
                  ${item.series ? `<span><strong>Rondas/Bloques:</strong> ${esc(item.series)}</span>` : ''}
                  ${item.objetivo ? `<span><strong>Metros/Reps:</strong> ${esc(item.objetivo)}</span>` : ''}
                  ${item.intensidad ? `<span><strong>Formato/Ritmo:</strong> ${esc(item.intensidad)}</span>` : ''}
                </div>
                ${item.notas ? `<small style="display:block; margin-top:4px; opacity:0.75;">Nota: ${esc(item.notas)}</small>` : ''}
              </div>
              ${video ? `
                <a href="${esc(video)}" target="_blank" rel="noopener noreferrer">
                  <button type="button" class="secondary">Ver técnica</button>
                </a>
              ` : ''}
            </div>

            ${ultimaAnterior ? `
              <div style="margin-top:10px; padding:8px 10px; border-radius:6px; background:rgba(255,255,255,0.04); font-size:0.88rem;">
                <strong>Última marca:</strong> ${esc(resumenMarcaHibrido(ultimaAnterior))}
              </div>
            ` : ''}

            ${bloqueCargaHtml}
          </div>
        `;
      }).join('')}

      <div class="card">
        <h4 style="margin-top:0;">Finalizar ${esc(diaActivoHibrido)} (Híbrido)</h4>
        <form id="form-cerrar-sesion-h" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="ses-rpe-h" required style="min-width:160px;">
            <option value="">RPE de la sesión (1-10)...</option>
            ${[1,2,3,4,5,6,7,8,9,10].map(n => `<option value="${n}">RPE ${n}</option>`).join('')}
          </select>
          <input id="ses-notas-h" type="text" maxlength="250" placeholder="Notas opcionales (ritmo, sensaciones...)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion-h">✓ Finalizar sesión</button>
        </form>
      </div>
    `;

    cont.querySelectorAll('[data-select-dia-h]').forEach(btn => {
      btn.onclick = () => {
        diaActivoHibrido = btn.dataset.selectDiaH;
        editandoHibridoId = null;
        feedback('');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-crono-toggle').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.cronoId;
        const form = btn.closest('form');
        const inputTiempo = form.elements.tiempo;

        let c = cronometros.get(id);
        if (!c) {
          c = { acumuladoMs: 0, inicioMs: null, intervalId: null };
          cronometros.set(id, c);
        }

        if (c.inicioMs == null) {
          c.inicioMs = Date.now();
          btn.textContent = '⏸ Pausar';
          btn.classList.remove('secondary');

          const actualizar = () => {
            const totalSeg = Math.floor((c.acumuladoMs + (Date.now() - c.inicioMs)) / 1000);
            inputTiempo.value = formatearSegundos(totalSeg);
          };
          actualizar();
          c.intervalId = setInterval(actualizar, 250);
        } else {
          detenerCronometro(id);
          inputTiempo.value = formatearSegundos(Math.floor(c.acumuladoMs / 1000));
          btn.textContent = '⏱ Seguir';
          btn.classList.add('secondary');
        }
      };
    });

    cont.querySelectorAll('.btn-crono-reset').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.cronoId;
        const form = btn.closest('form');
        const btnToggle = form.querySelector('.btn-crono-toggle');

        detenerCronometro(id);
        cronometros.delete(id);
        form.elements.tiempo.value = '';
        if (btnToggle) {
          btnToggle.textContent = '⏱ Iniciar';
          btnToggle.classList.add('secondary');
        }
      };
    });

    cont.querySelectorAll('.form-hibrido').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const id = form.dataset.rutinaId;

        const c = cronometros.get(id);
        if (c && c.inicioMs != null) {
          detenerCronometro(id);
          form.elements.tiempo.value = formatearSegundos(Math.floor(c.acumuladoMs / 1000));
        }

        const tiempoSeg = parsearTiempoASegundos(form.elements.tiempo.value);
        if (Number.isNaN(tiempoSeg)) {
          return feedback('Formato de tiempo inválido. Usá mm:ss (ej: 4:30) o segundos (ej: 90).', true);
        }

        const distVal = form.elements.distancia_metros.value.trim();
        const repsVal = form.elements.repeticiones.value.trim();
        const distancia = distVal !== '' ? Number(distVal) : null;
        const reps = repsVal !== '' ? parseInt(repsVal, 10) : null;

        if (tiempoSeg === null && distancia === null && reps === null) {
          return feedback('Cargá al menos un dato (tiempo, metros o reps) para guardar.', true);
        }

        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        const { error } = await supabase
          .from('registro_hibrido')
          .insert({
            alumno_id: perfilAlumno.id,
            rutina_id: id,
            ejercicio_id: form.dataset.ejercicioId || null,
            dia: diaActivoHibrido,
            ejercicio: form.dataset.ejercicio,
            tiempo_segundos: tiempoSeg,
            distancia_metros: distancia,
            repeticiones: reps
          });
        btn.disabled = false;

        if (error) return feedback(`Error al guardar marca híbrida: ${error.message}`, true);

        await cargarDatos();
        renderNav();
        feedback('Marca guardada. Tenés 5 minutos si necesitás corregirla.');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-editar-hibrido').forEach(btn => {
      btn.onclick = () => {
        editandoHibridoId = btn.dataset.registroId;
        feedback('');
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.btn-cancelar-edicion-h').forEach(btn => {
      btn.onclick = () => {
        editandoHibridoId = null;
        renderModuloHibrido(cont);
      };
    });

    cont.querySelectorAll('.form-editar-hibrido').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const regId = form.dataset.registroId;
        const regActual = historialHibrido.find(r => r.id === regId);

        if (!regActual || msRestantesEdicion(regActual.creado_en) <= 0) {
          editandoHibridoId = null;
          feedback('Se venció la ventana de 5 minutos para editar este registro.', true);
          renderModuloHibrido(cont);
          return;
        }

        const tiempoSeg = parsearTiempoASegundos(form.elements.tiempo.value);
        if (Number.isNaN(tiempoSeg)) {
          return feedback('Formato de tiempo inválido. Usá mm:ss (ej: 4:30) o segundos.', true);
        }

        const distVal = form.elements.distancia_metros.value.trim();
        const repsVal = form.elements.repeticiones.value.trim();
        const distancia = distVal !== '' ? Number(distVal) : null;
        const reps = repsVal !== '' ? parseInt(repsVal, 10) : null;

        if (tiempoSeg === null && distancia === null && reps === null) {
          return feedback('Cargá al menos un dato para actualizar.', true);
        }

        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        const { error } = await supabase
          .from('registro_hibrido')
          .update({
            tiempo_segundos: tiempoSeg,
            distancia_metros: distancia,
            repeticiones: reps
          })
          .eq('id', regId);
        btn.disabled = false;

        if (error) return feedback(`Error al actualizar: ${error.message}`, true);

        editandoHibridoId = null;
        await cargarDatos();
        renderNav();
        feedback('Marca actualizada correctamente.');
        renderModuloHibrido(cont);
      };
    });

    const formCerrar = document.getElementById('form-cerrar-sesion-h');
    if (formCerrar) {
      formCerrar.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-cerrar-sesion-h');
        const rpe = parseInt(document.getElementById('ses-rpe-h').value, 10);
        const notas = document.getElementById('ses-notas-h').value.trim() || null;

        btn.disabled = true;
        const { error } = await supabase
          .from('registro_sesiones')
          .insert({
            alumno_id: perfilAlumno.id,
            modulo: 'hibrido',
            dia: diaObj.dia,
            dia_num: diaObj.dia_num,
            rpe,
            notas
          });
        btn.disabled = false;

        if (error) return feedback(`Error al finalizar sesión híbrida: ${error.message}`, true);

        editandoHibridoId = null;
        await cargarDatos();
        renderNav();
        diaActivoHibrido = diaHoyTocaHibrido;
        feedback(`¡Sesión Híbrida completada! Próxima: ${diaHoyTocaHibrido}.`);
        renderModuloHibrido(cont);
      };
    }
  }

  await cargarDatos();
  renderNav();
  renderContenido();
}
