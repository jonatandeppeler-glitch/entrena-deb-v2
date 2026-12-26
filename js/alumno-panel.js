import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const VENTANA_EDICION_MS = 5 * 60 * 1000; // 5 minutos

// Fórmula de Epley (solo para series de hasta 10 reps)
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

function msRestantesEdicion(fechaIso) {
  if (!fechaIso) return 0;
  const diff = Date.now() - new Date(fechaIso).getTime();
  return Math.max(0, VENTANA_EDICION_MS - diff);
}

export async function renderAlumnoPanel(container, perfilAlumno, onLogout) {
  let config = {};
  let rutinasFuerza = [];
  let historialFuerza = [];
  let ultimaSesionFuerza = null;
  let diaHoyToca = null;
  let diaActivo = null;
  let tabActiva = 'fuerza';
  let editandoRegistroId = null;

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

  document.getElementById('btn-salir').onclick = onLogout;

  const feedback = (texto, esError = false) => {
    const el = document.getElementById('alumno-feedback');
    el.innerHTML = texto ? `<div class="${esError ? 'err' : 'msg'}">${esc(texto)}</div>` : '';
  };

  async function cargarDatos() {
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

    const { data: rutinas, error: errRut } = await supabase
      .from('rutinas_asignadas')
      .select('*, catalogo:ejercicio_id(video_url, url_media, es_ancla, grupo_muscular)')
      .eq('alumno_id', perfilAlumno.id)
      .eq('modulo', 'fuerza')
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true });

    if (errRut) {
      feedback(`Error al cargar rutina de fuerza: ${errRut.message}`, true);
      rutinasFuerza = [];
    } else {
      rutinasFuerza = rutinas || [];
    }

    const { data: regs, error: errRegs } = await supabase
      .from('registro_fuerza')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .order('creado_en', { ascending: false })
      .limit(200);

    if (errRegs) {
      feedback(`Error al cargar historial de cargas: ${errRegs.message}`, true);
      historialFuerza = [];
    } else {
      historialFuerza = regs || [];
    }

    const { data: sesion, error: errSes } = await supabase
      .from('registro_sesiones')
      .select('*')
      .eq('alumno_id', perfilAlumno.id)
      .eq('modulo', 'fuerza')
      .order('creado_en', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!errSes) {
      ultimaSesionFuerza = sesion || null;
    }

    const diasUnicos = obtenerDiasOrdenados();
    if (diasUnicos.length > 0) {
      if (ultimaSesionFuerza) {
        const idxUltimo = diasUnicos.findIndex(d => d.dia === ultimaSesionFuerza.dia);
        const idxSiguiente = idxUltimo >= 0 ? (idxUltimo + 1) % diasUnicos.length : 0;
        diaHoyToca = diasUnicos[idxSiguiente].dia;
      } else {
        diaHoyToca = diasUnicos[0].dia;
      }

      if (!diaActivo || !diasUnicos.some(d => d.dia === diaActivo)) {
        diaActivo = diaHoyToca;
      }
    } else {
      diaHoyToca = null;
      diaActivo = null;
    }
  }

  function obtenerDiasOrdenados() {
    const mapa = new Map();
    rutinasFuerza.forEach(item => {
      const clave = item.dia || 'Día 1';
      if (!mapa.has(clave)) {
        mapa.set(clave, { dia: clave, dia_num: item.dia_num ?? 0 });
      }
    });
    return Array.from(mapa.values()).sort((a, b) => a.dia_num - b.dia_num);
  }

  function renderNav() {
    const tabs = [
      config.switch_fuerza && { key: 'fuerza', label: 'Fuerza' },
      config.switch_hibrido && { key: 'hibrido', label: 'Híbrido' },
      config.switch_actividad_extra && { key: 'actividad_extra', label: 'Actividad Extra' },
      config.switch_nutricion && { key: 'nutricion', label: 'Nutrición' },
      config.switch_mediciones && { key: 'mediciones', label: 'Mediciones' },
      config.switch_gamificacion && { key: 'gamificacion', label: 'Trofeos' }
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
        tabActiva = btn.dataset.tabAlumno;
        editandoRegistroId = null;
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

    cont.innerHTML = `
      <div class="card">
        <h3 style="margin-top:0;">Módulo en construcción</h3>
        <p style="opacity:0.75;">Esta sección va a estar disponible muy pronto.</p>
      </div>
    `;
  }

  function renderModuloFuerza(cont) {
    const dias = obtenerDiasOrdenados();

    if (dias.length === 0) {
      cont.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0;">Módulo de Fuerza</h3>
          <p style="opacity:0.75;">Todavía no tenés ejercicios asignados. Pedile a tu instructor que cargue tu rutina.</p>
        </div>
      `;
      return;
    }

    const itemsDia = rutinasFuerza.filter(r => (r.dia || 'Día 1') === diaActivo);
    const diaObj = dias.find(d => d.dia === diaActivo) || { dia: diaActivo, dia_num: 1 };

    cont.innerHTML = `
      <!-- ENCABEZADO HOY TOCA + SELECTOR DE DÍAS -->
      <div class="card">
        <div class="row" style="justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="badge">Hoy toca: ${esc(diaHoyToca)}</span>
            ${ultimaSesionFuerza ? `<small style="margin-left:8px; opacity:0.75;">Última sesión: ${esc(ultimaSesionFuerza.dia)}</small>` : ''}
          </div>
          ${config.sede?.nombre ? `<small style="opacity:0.75;">Sede: ${esc(config.sede.nombre)}</small>` : ''}
        </div>

        <div class="row" style="gap:8px; flex-wrap:wrap;">
          ${dias.map(d => `
            <button type="button" data-select-dia="${esc(d.dia)}" class="${d.dia === diaActivo ? '' : 'secondary'}">
              ${esc(d.dia)}${d.dia === diaHoyToca ? ' ★' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      <!-- TARJETAS DE EJERCICIOS DEL DÍA -->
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
        const estaEditando = !!registroHoy && editandoRegistroId === registroHoy.id && puedeEditar;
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
              <button type="button" class="secondary btn-cancelar-edicion">Cancelar</button>
            </form>
          `;
        } else {
          bloqueCargaHtml = `
            <div class="row" style="margin-top:12px; gap:10px; align-items:center; flex-wrap:wrap;">
              <span class="badge">
                ✓ Registrado hoy: ${esc(registroHoy.peso_kg)} kg × ${esc(registroHoy.reps)} reps${registroHoy.rm_estimado ? ` (1RM: ${esc(registroHoy.rm_estimado)})` : ''}
              </span>
              ${puedeEditar
                ? `<button type="button" class="secondary btn-editar-registro" data-registro-id="${esc(registroHoy.id)}">Editar (${minRestantes} min)</button>`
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

      <!-- CERRAR SESIÓN DEL DÍA -->
      <div class="card">
        <h4 style="margin-top:0;">Finalizar ${esc(diaActivo)}</h4>
        <form id="form-cerrar-sesion" class="row" style="gap:8px; flex-wrap:wrap; align-items:center;">
          <select id="ses-rpe" required style="min-width:160px;">
            <option value="">RPE de la sesión (1-10)...</option>
            ${[1,2,3,4,5,6,7,8,9,10].map(n => `<option value="${n}">RPE ${n}</option>`).join('')}
          </select>
          <input id="ses-notas" type="text" maxlength="250" placeholder="Notas opcionales (cómo te sentiste, molestias...)" style="flex:1; min-width:200px;" />
          <button type="submit" id="btn-cerrar-sesion">✓ Finalizar sesión</button>
        </form>
      </div>
    `;

    // Selector de día
    cont.querySelectorAll('[data-select-dia]').forEach(btn => {
      btn.onclick = () => {
        diaActivo = btn.dataset.selectDia;
        editandoRegistroId = null;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    // Guardar Top Set del día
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
            dia: diaActivo,
            ejercicio: form.dataset.ejercicio,
            peso_kg: peso,
            reps,
            rm_estimado: rm
          });
        btn.disabled = false;

        if (error) {
          return feedback(`Error al guardar: ${error.message}`, true);
        }

        feedback('Top Set guardado. Tenés 5 minutos si necesitás corregirlo.');
        await cargarDatos();
        renderModuloFuerza(cont);
      };
    });

    // Abrir edición (dentro de los 5 min)
    cont.querySelectorAll('.btn-editar-registro').forEach(btn => {
      btn.onclick = () => {
        editandoRegistroId = btn.dataset.registroId;
        feedback('');
        renderModuloFuerza(cont);
      };
    });

    // Cancelar edición
    cont.querySelectorAll('.btn-cancelar-edicion').forEach(btn => {
      btn.onclick = () => {
        editandoRegistroId = null;
        renderModuloFuerza(cont);
      };
    });

    // Guardar edición
    cont.querySelectorAll('.form-editar-fuerza').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const regId = form.dataset.registroId;
        const regActual = historialFuerza.find(r => r.id === regId);

        if (!regActual || msRestantesEdicion(regActual.creado_en) <= 0) {
          editandoRegistroId = null;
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
          .update({
            peso_kg: peso,
            reps,
            rm_estimado: rm
          })
          .eq('id', regId);
        btn.disabled = false;

        if (error) {
          return feedback(`Error al actualizar: ${error.message}`, true);
        }

        editandoRegistroId = null;
        feedback('Registro actualizado correctamente.');
        await cargarDatos();
        renderModuloFuerza(cont);
      };
    });

    // Finalizar sesión y avanzar "Hoy toca"
    const formCerrar = document.getElementById('form-cerrar-sesion');
    if (formCerrar) {
      formCerrar.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-cerrar-sesion');
        const rpe = parseInt(document.getElementById('ses-rpe').value, 10);
        const notas = document.getElementById('ses-notas').value.trim() || null;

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

        if (error) {
          return feedback(`Error al finalizar sesión: ${error.message}`, true);
        }

        editandoRegistroId = null;
        await cargarDatos();
        diaActivo = diaHoyToca;
        feedback(`¡Sesión completada! Próxima sesión: ${diaHoyToca}.`);
        renderModuloFuerza(cont);
      };
    }
  }

  await cargarDatos();
  renderNav();
  renderContenido();
}
