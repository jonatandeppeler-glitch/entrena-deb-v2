import { supabase } from './auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const TITULOS_FANTASIA = [
  '🔥 Misión: Activar Motores',
  '⚡ Modo Imparable',
  '💥 Pura Potencia',
  '🚀 Nivel Jefe',
  '🏆 Cierre a Todo Ritmo',
  '🦾 Sin Excusas'
];

function calcular1RM(peso, reps) {
  const p = Number(peso);
  const r = Number(reps);
  if (!p || p <= 0 || !r || r <= 0 || r > 10) return null;
  if (r === 1) return Math.round(p * 10) / 10;
  return Math.round(p * (1 + r / 30) * 10) / 10;
}

function formatearSegundos(seg) {
  if (seg == null || Number.isNaN(Number(seg))) return '0:00';
  const total = Math.max(0, Math.round(Number(seg)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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

function resumenMarcaHibrido(reg) {
  if (!reg) return '';
  const partes = [];
  if (reg.tiempo_segundos != null) partes.push(`⏱ ${formatearSegundos(reg.tiempo_segundos)}`);
  if (reg.distancia_metros != null) partes.push(`${reg.distancia_metros} m`);
  return partes.join(' · ') || 'Completado';
}

export async function renderAlumnoPanelV2(container, perfilAlumno, perfilConfig, onLogout) {
  let moduloActivo = 'fuerza'; // 'fuerza' | 'hibrido'
  let vista = 'dias'; // 'dias' | 'ejercicios' | 'entrenando' | 'topset' | 'cerrar_sesion' | 'celebracion'

  let rutinas = [];
  let registrosHistorialFuerza = {};  // rutina_id o nombre -> { peso_kg, repeticiones, rm_estimado }
  let registrosHistorialHibrido = {}; // rutina_id o nombre -> { tiempo_segundos, distancia_metros }
  let ultimaSesionFuerza = null;
  let ultimaSesionHibrido = null;

  let ejerciciosCompletadosHoy = new Set(); // String(rutina.id)
  let seriesCompletadas = {}; // String(rutina.id) -> [bool, ...]

  let diaSeleccionadoNum = null;
  let ejercicioActivoId = null;
  let ultimaCelebracion = null;

  // Timers controlados
  let intervaloDescanso = null;
  let tiempoRestante = 0;

  let intervaloCrono = null;
  let cronoAcumuladoMs = 0;
  let cronoInicioMs = null;

  let timeoutCelebracion = null;

  function obtenerSegundosCrono() {
    const extra = cronoInicioMs != null ? (Date.now() - cronoInicioMs) : 0;
    return Math.floor((cronoAcumuladoMs + extra) / 1000);
  }

  function pausarCronoHibrido() {
    if (intervaloCrono) {
      clearInterval(intervaloCrono);
      intervaloCrono = null;
    }
    if (cronoInicioMs != null) {
      cronoAcumuladoMs += Date.now() - cronoInicioMs;
      cronoInicioMs = null;
    }
  }

  function reiniciarCronoHibrido() {
    pausarCronoHibrido();
    cronoAcumuladoMs = 0;
    cronoInicioMs = null;
  }

  function limpiarTimers(resetearCrono = true) {
    if (intervaloDescanso) {
      clearInterval(intervaloDescanso);
      intervaloDescanso = null;
    }
    tiempoRestante = 0;
    if (resetearCrono) {
      reiniciarCronoHibrido();
    } else {
      pausarCronoHibrido();
    }
    if (timeoutCelebracion) {
      clearTimeout(timeoutCelebracion);
      timeoutCelebracion = null;
    }
  }

  container.innerHTML = `
    <style>
      .duo-wrap {
        font-family: 'Nunito', system-ui, -apple-system, sans-serif;
        max-width: 540px;
        min-height: 100dvh;
        margin: 0 auto;
        padding: 12px 12px 76px 12px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
      }
      #v2-contenido {
        flex: 1;
        display: flex;
        flex-direction: column;
      }
      .duo-card {
        background: #131f24;
        border: 2px solid #273b45;
        border-radius: 20px;
        padding: 18px;
        margin-bottom: 12px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.35);
      }
      #v2-contenido > .duo-card {
        flex: 1;
        display: flex;
        flex-direction: column;
        margin-bottom: 0;
      }
      .duo-card.ancla-card {
        border-color: #ffc800;
        box-shadow: 0 0 22px rgba(255, 200, 0, 0.16);
      }
      .duo-btn {
        background: #58cc02;
        color: #ffffff;
        border: none;
        border-bottom: 4px solid #46a302;
        border-radius: 14px;
        padding: 14px 16px;
        font-family: inherit;
        font-weight: 800;
        font-size: 1rem;
        cursor: pointer;
        transition: transform 0.1s, border-bottom-width 0.1s;
      }
      .duo-btn:active {
        transform: translateY(2px);
        border-bottom-width: 2px;
      }
      .duo-btn.secondary {
        background: #1cb0f6;
        border-bottom-color: #1488c9;
      }
      .duo-btn.ghost {
        background: #1e293b;
        border-bottom-color: #0f172a;
        color: #cbd5e1;
      }

      /* Carrusel con flechas (Tarjeta 1) */
      .carrusel-shell {
        flex: 1;
        position: relative;
        display: flex;
        align-items: stretch;
      }
      .carrusel-dias {
        flex: 1;
        display: flex;
        align-items: stretch;
        gap: 12px;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        scroll-behavior: smooth;
        padding: 6px 6px 10px 6px;
        scrollbar-width: none;
      }
      .carrusel-dias::-webkit-scrollbar { display: none; }
      .carrusel-arrow {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        z-index: 10;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        border: 2px solid #334155;
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        font-size: 1.5rem;
        font-weight: 900;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(0,0,0,0.45);
      }
      .carrusel-arrow:hover {
        border-color: #1cb0f6;
        color: #1cb0f6;
      }
      .carrusel-arrow.left { left: -6px; }
      .carrusel-arrow.right { right: -6px; }

      .dia-card {
        scroll-snap-align: center;
        flex: 0 0 86%;
        min-height: 52dvh;
        background: linear-gradient(180deg, #1e293b 0%, #131f24 100%);
        border: 2px solid #334155;
        border-bottom: 5px solid #0f172a;
        border-radius: 22px;
        padding: 26px 20px;
        text-align: center;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: center;
      }
      .dia-card.hoy-toca {
        border-color: #58cc02;
        box-shadow: 0 0 20px rgba(88, 204, 2, 0.18);
      }
      .dia-card:active {
        transform: translateY(2px);
      }

      /* Lista de ejercicios (Tarjeta 2) */
      .ej-opcion {
        width: 100%;
        text-align: left;
        background: #1e293b;
        border: 2px solid #334155;
        border-bottom: 4px solid #0f172a;
        border-radius: 16px;
        padding: 15px 16px;
        margin-bottom: 10px;
        color: #f8fafc;
        cursor: pointer;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .ej-opcion.ancla {
        border-color: #ffc800;
        background: linear-gradient(90deg, rgba(255, 200, 0, 0.12), #1e293b 65%);
      }
      .ej-opcion.hecho {
        border-color: #58cc02;
        background: rgba(88, 204, 2, 0.1);
      }

      /* Banner de Ejercicio Ancla (Tarjeta 3) */
      .ancla-banner {
        background: linear-gradient(90deg, rgba(255, 200, 0, 0.2), rgba(255, 200, 0, 0.06));
        border: 2px solid #ffc800;
        border-radius: 14px;
        padding: 10px 12px;
        margin-bottom: 12px;
        display: flex;
        align-items: center;
        gap: 10px;
      }

      /* Chips de info (RIR, series, notas) */
      .info-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin: 8px 0 12px 0;
      }
      .info-chip {
        background: #1e293b;
        border: 1px solid #334155;
        color: #e2e8f0;
        padding: 5px 10px;
        border-radius: 999px;
        font-size: 0.8rem;
        font-weight: 800;
      }

      /* Barra de series (Tarjeta 3 - Fuerza) */
      .barra-series {
        display: flex;
        gap: 8px;
        margin: 14px 0 18px 0;
      }
      .bloque-serie {
        flex: 1;
        height: 58px;
        border-radius: 14px;
        background: #1e293b;
        border: 2px solid #334155;
        border-bottom: 4px solid #0f172a;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 900;
        font-size: 1.15rem;
        color: #f8fafc;
        cursor: pointer;
        user-select: none;
      }
      .bloque-serie.hecho {
        background: #58cc02;
        border-color: #46a302;
        color: #fff;
      }

      /* Cronómetro ascendente grande (Tarjeta 3 - Híbrido) */
      .caja-crono-hibrido {
        background: #0f172a;
        border: 2px solid #1cb0f6;
        border-radius: 20px;
        padding: 22px 16px;
        margin: 12px 0 16px 0;
        text-align: center;
      }
      .crono-display {
        font-family: 'Fredoka', monospace;
        font-size: 3.4rem;
        font-weight: 700;
        color: #1cb0f6;
        letter-spacing: 2px;
        margin: 6px 0 16px 0;
      }

      #btn-ir-topset,
      #btn-fin-dia {
        margin-top: auto;
      }

      /* Cronómetro descanso integrado adentro de Tarjeta 3 (Fuerza) */
      .caja-descanso {
        background: #0f172a;
        border: 2px solid #1cb0f6;
        border-radius: 16px;
        padding: 12px 14px;
        margin-bottom: 12px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }

      /* Barra de progreso */
      .progreso-wrap {
        background: #1e293b;
        border-radius: 999px;
        height: 14px;
        overflow: hidden;
        border: 2px solid #273b45;
        margin: 8px 0 14px 0;
      }
      .progreso-fill {
        height: 100%;
        background: linear-gradient(90deg, #58cc02, #89e219);
        transition: width 0.3s ease;
      }

      /* Selector RPE (1 a 10) */
      .rpe-grid {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 8px;
        margin: 12px 0 18px 0;
      }
      .rpe-btn {
        height: 48px;
        border-radius: 12px;
        background: #1e293b;
        border: 2px solid #334155;
        border-bottom: 4px solid #0f172a;
        color: #f8fafc;
        font-family: 'Fredoka', sans-serif;
        font-size: 1.15rem;
        font-weight: 700;
        cursor: pointer;
      }
      .rpe-btn.activo {
        background: #ffc800;
        border-color: #ca8a04;
        color: #0f172a;
      }

      /* Inputs grandes */
      .duo-input {
        width: 100%;
        background: #0f172a;
        color: #ffffff;
        border: 2px solid #334155;
        border-radius: 14px;
        padding: 15px;
        font-size: 1.3rem;
        font-weight: 800;
        text-align: center;
        box-sizing: border-box;
      }
      .duo-input.texto {
        font-size: 1rem;
        font-weight: 700;
        text-align: left;
      }
      .duo-input:focus {
        outline: none;
        border-color: #58cc02;
      }
    </style>

    <div class="duo-wrap">
      <div class="duo-card row" style="justify-content:space-between; align-items:center; padding:12px 16px;">
        <div>
          <strong style="font-size:1.1rem; color:#f8fafc;">🔥 entrena.deb</strong>
          <div style="font-size:0.8rem; color:#ffc800; font-weight:800;">Hola, ${esc(perfilAlumno.nombre)}</div>
        </div>
        <button class="duo-btn ghost" id="btn-salir" style="padding:8px 12px; font-size:0.85rem;">Salir</button>
      </div>

      <div id="v2-contenido"></div>
    </div>
  `;

  document.getElementById('btn-salir').onclick = () => {
    limpiarTimers(true);
    onLogout();
  };

  await Promise.all([cargarRutinas(), cargarHistorial()]);
  render();

  async function cargarRutinas() {
    const { data } = await supabase
      .from('rutinas_asignadas')
      .select('*, catalogo:ejercicio_id(video_url, url_media, es_ancla, grupo_muscular)')
      .eq('alumno_id', perfilAlumno.id)
      .eq('activo', true)
      .order('dia_num', { ascending: true })
      .order('orden', { ascending: true });

    rutinas = data || [];
  }

  async function cargarHistorial() {
    const [{ data: dataF }, { data: dataH }, { data: dataSes }] = await Promise.all([
      supabase
        .from('registro_fuerza')
        .select('rutina_id, ejercicio, peso_kg, reps, rm_estimado, creado_en')
        .eq('alumno_id', perfilAlumno.id)
        .order('creado_en', { ascending: false })
        .limit(200),
      supabase
        .from('registro_hibrido')
        .select('rutina_id, ejercicio, tiempo_segundos, distancia_metros, creado_en')
        .eq('alumno_id', perfilAlumno.id)
        .order('creado_en', { ascending: false })
        .limit(200),
      supabase
        .from('registro_sesiones')
        .select('modulo, dia, dia_num, creado_en')
        .eq('alumno_id', perfilAlumno.id)
        .order('creado_en', { ascending: false })
        .limit(50)
    ]);

    registrosHistorialFuerza = {};
    (dataF || []).forEach(reg => {
      const dato = { peso_kg: reg.peso_kg, repeticiones: reg.reps, rm_estimado: reg.rm_estimado };
      if (reg.rutina_id && !registrosHistorialFuerza[reg.rutina_id]) {
        registrosHistorialFuerza[reg.rutina_id] = dato;
      }
      const claveNombre = (reg.ejercicio || '').toLowerCase();
      if (claveNombre && !registrosHistorialFuerza[claveNombre]) {
        registrosHistorialFuerza[claveNombre] = dato;
      }
    });

    registrosHistorialHibrido = {};
    (dataH || []).forEach(reg => {
      if (reg.tiempo_segundos == null && reg.distancia_metros == null) return;
      const dato = {
        tiempo_segundos: reg.tiempo_segundos,
        distancia_metros: reg.distancia_metros
      };
      if (reg.rutina_id && !registrosHistorialHibrido[reg.rutina_id]) {
        registrosHistorialHibrido[reg.rutina_id] = dato;
      }
      const claveNombre = (reg.ejercicio || '').toLowerCase();
      if (claveNombre && !registrosHistorialHibrido[claveNombre]) {
        registrosHistorialHibrido[claveNombre] = dato;
      }
    });

    const sesiones = dataSes || [];
    ultimaSesionFuerza = sesiones.find(s => s.modulo === 'fuerza') || null;
    ultimaSesionHibrido = sesiones.find(s => s.modulo === 'hibrido') || null;
  }

  function obtenerDiasDelModulo() {
    const map = {};
    rutinas
      .filter(r => r.modulo === moduloActivo)
      .forEach(r => {
        if (!map[r.dia_num]) {
          map[r.dia_num] = {
            num: r.dia_num,
            label: r.dia || `Día ${r.dia_num}`,
            ejercicios: []
          };
        }
        map[r.dia_num].ejercicios.push(r);
      });
    return Object.values(map).sort((a, b) => a.num - b.num);
  }

  function calcularDiaSugerido(dias) {
    if (dias.length === 0) return null;
    const ultima = moduloActivo === 'fuerza' ? ultimaSesionFuerza : ultimaSesionHibrido;
    if (!ultima) return dias[0].num;
    const idx = dias.findIndex(d => d.label === ultima.dia || d.num === ultima.dia_num);
    const idxSig = idx >= 0 ? (idx + 1) % dias.length : 0;
    return dias[idxSig].num;
  }

  function render() {
    const root = document.getElementById('v2-contenido');
    if (!root) return;

    if (vista === 'dias') renderTarjeta1Dias(root);
    else if (vista === 'ejercicios') renderTarjeta2Ejercicios(root);
    else if (vista === 'entrenando') renderTarjeta3Entrenando(root);
    else if (vista === 'topset') renderTarjeta4TopSet(root);
    else if (vista === 'cerrar_sesion') renderTarjetaCerrarSesion(root);
    else if (vista === 'celebracion') renderTarjeta4Continuacion(root);
  }

  // TARJETA 1: CARRUSEL DE DÍAS CON FLECHAS Y "HOY TOCA"
  function renderTarjeta1Dias(root) {
    limpiarTimers(true);
    const dias = obtenerDiasDelModulo();
    const diaSugeridoNum = calcularDiaSugerido(dias);
    const ultimaSes = moduloActivo === 'fuerza' ? ultimaSesionFuerza : ultimaSesionHibrido;

    root.innerHTML = `
      <div class="row" style="gap:8px; margin-bottom:14px;">
        <button class="duo-btn ${moduloActivo === 'fuerza' ? '' : 'ghost'}" data-mod="fuerza" style="flex:1;">🏋️ Fuerza</button>
        <button class="duo-btn ${moduloActivo === 'hibrido' ? 'secondary' : 'ghost'}" data-mod="hibrido" style="flex:1;">⚡ Híbrido</button>
      </div>

      <div class="duo-card">
        <div class="row" style="justify-content:space-between; align-items:center; gap:8px;">
          <h3 style="margin:0; color:#f8fafc; font-family:'Fredoka', sans-serif; font-size:1.35rem;">Tu semana de entrenamiento</h3>
        </div>
        <p style="margin:4px 0 12px 0; color:#94a3b8; font-size:0.88rem;">
          Deslizá o usá las flechas para elegir tu misión.${ultimaSes ? ` Última: <strong style="color:#cbd5e1;">${esc(ultimaSes.dia)}</strong>.` : ''}
        </p>

        ${dias.length === 0 ? `<p style="color:#94a3b8;">No tenés rutinas cargadas en ${moduloActivo}.</p>` : `
          <div class="carrusel-shell">
            ${dias.length > 1 ? `<button type="button" class="carrusel-arrow left" id="btn-car-prev" aria-label="Día anterior">‹</button>` : ''}
            <div class="carrusel-dias" id="carrusel-dias">
              ${dias.map((d, idx) => {
                const hechos = d.ejercicios.filter(e => ejerciciosCompletadosHoy.has(String(e.id))).length;
                const esHoyToca = d.num === diaSugeridoNum;
                const tituloFantasia = TITULOS_FANTASIA[idx % TITULOS_FANTASIA.length];
                const previewEj = d.ejercicios.slice(0, 4);
                const restantes = d.ejercicios.length - previewEj.length;

                return `
                  <div class="dia-card ${esHoyToca ? 'hoy-toca' : ''}" data-elegir-dia="${d.num}">
                    <div style="width:100%;">
                      <div style="display:flex; justify-content:center; gap:6px; flex-wrap:wrap;">
                        <span style="display:inline-block; background:#0f172a; border:2px solid #334155; color:#1cb0f6; padding:4px 12px; border-radius:999px; font-size:0.78rem; font-weight:900; text-transform:uppercase;">
                          ${esc(d.label)} · ${d.ejercicios.length} ej.
                        </span>
                        ${esHoyToca ? `
                          <span style="display:inline-block; background:#58cc02; color:#0f172a; padding:4px 10px; border-radius:999px; font-size:0.78rem; font-weight:900; text-transform:uppercase;">
                            ★ Hoy toca
                          </span>
                        ` : ''}
                      </div>
                      <div style="font-family:'Fredoka', sans-serif; font-size:1.45rem; font-weight:700; color:#f8fafc; margin-top:10px; line-height:1.2;">
                        ${tituloFantasia}
                      </div>
                    </div>

                    <div style="width:100%; display:flex; flex-direction:column; gap:8px; margin:16px 0;">
                      ${previewEj.map(ej => {
                        const esAncla = !!ej.catalogo?.es_ancla;
                        return `
                          <div style="background:#0f172a; border:2px solid ${esAncla ? '#ffc800' : '#273b45'}; border-radius:12px; padding:10px 12px; font-size:0.88rem; font-weight:800; color:#e2e8f0; text-align:left; display:flex; align-items:center; justify-content:space-between; gap:8px;">
                            <div style="display:flex; align-items:center; gap:8px; overflow:hidden;">
                              <span style="color:${esAncla ? '#ffc800' : (moduloActivo === 'hibrido' ? '#1cb0f6' : '#58cc02')};">${esAncla ? '★' : '●'}</span>
                              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(ej.ejercicio)}</span>
                            </div>
                            ${esAncla ? `<span style="font-size:0.7rem; color:#ffc800; font-weight:900; flex-shrink:0;">ANCLA</span>` : ''}
                          </div>
                        `;
                      }).join('')}
                      ${restantes > 0 ? `<div style="font-size:0.82rem; color:#94a3b8; font-weight:800;">+ ${restantes} ejercicio${restantes > 1 ? 's' : ''} más</div>` : ''}
                    </div>

                    <div style="width:100%;">
                      ${hechos > 0 ? `<div style="color:#58cc02; font-size:0.85rem; font-weight:800; margin-bottom:8px;">✅ ${hechos}/${d.ejercicios.length} completados hoy</div>` : ''}
                      <span class="duo-btn ${moduloActivo === 'hibrido' ? 'secondary' : ''}" style="display:block; width:100%; box-sizing:border-box; font-family:'Fredoka', sans-serif; font-size:1.05rem;">
                        ¡Vamos a entrenar! →
                      </span>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
            ${dias.length > 1 ? `<button type="button" class="carrusel-arrow right" id="btn-car-next" aria-label="Día siguiente">›</button>` : ''}
          </div>
        `}
      </div>
    `;

    root.querySelectorAll('[data-mod]').forEach(btn => {
      btn.onclick = () => {
        moduloActivo = btn.dataset.mod;
        render();
      };
    });

    root.querySelectorAll('[data-elegir-dia]').forEach(card => {
      card.onclick = () => {
        diaSeleccionadoNum = Number(card.dataset.elegirDia);
        vista = 'ejercicios';
        render();
      };
    });

    const carrusel = document.getElementById('carrusel-dias');
    if (carrusel) {
      // Centrar automáticamente en el día sugerido ("Hoy toca")
      const cardHoy = carrusel.querySelector('.dia-card.hoy-toca');
      if (cardHoy) {
        setTimeout(() => {
          cardHoy.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        }, 50);
      }

      const btnPrev = document.getElementById('btn-car-prev');
      const btnNext = document.getElementById('btn-car-next');
      const paso = () => Math.max(260, carrusel.clientWidth * 0.85);

      if (btnPrev) btnPrev.onclick = () => carrusel.scrollBy({ left: -paso(), behavior: 'smooth' });
      if (btnNext) btnNext.onclick = () => carrusel.scrollBy({ left: paso(), behavior: 'smooth' });
    }
  }

  // TARJETA 2: ELEGIR EJERCICIO DEL DÍA
  function renderTarjeta2Ejercicios(root) {
    limpiarTimers(true);
    const items = rutinas.filter(r => r.modulo === moduloActivo && r.dia_num === diaSeleccionadoNum);
    const nombreDia = items[0]?.dia || `Día ${diaSeleccionadoNum}`;
    const hechosCount = items.filter(i => ejerciciosCompletadosHoy.has(String(i.id))).length;
    const pct = items.length ? Math.round((hechosCount / items.length) * 100) : 0;

    root.innerHTML = `
      <div class="duo-card">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:10px;">
          <button class="duo-btn ghost" id="btn-volver-dias" style="padding:8px 12px; font-size:0.85rem;">← Días</button>
          <strong style="color:#58cc02; font-size:0.95rem;">${esc(nombreDia)}</strong>
        </div>

        <div class="row" style="justify-content:space-between; font-size:0.85rem; font-weight:800; color:#cbd5e1;">
          <span>${hechosCount} de ${items.length} completados</span>
          <span style="color:#58cc02;">${pct}%</span>
        </div>
        <div class="progreso-wrap">
          <div class="progreso-fill" style="width:${pct}%;"></div>
        </div>

        <h3 style="margin:6px 0 12px 0; color:#f8fafc; font-family:'Fredoka', sans-serif;">
          ${hechosCount === 0 ? 'Elegí tu primer ejercicio' : 'Elegí tu siguiente ejercicio'}
        </h3>

        ${items.map(item => {
          const hecho = ejerciciosCompletadosHoy.has(String(item.id));
          const esAncla = !!item.catalogo?.es_ancla;
          return `
            <button class="ej-opcion ${hecho ? 'hecho' : (esAncla ? 'ancla' : '')}" data-elegir-ej="${esc(item.id)}">
              <div>
                <div style="font-weight:800; font-size:1rem; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                  <span>${hecho ? '✅ ' : ''}${esc(item.ejercicio)}</span>
                  ${esAncla ? `<span style="background:#ffc800; color:#0f172a; padding:2px 7px; border-radius:6px; font-size:0.7rem; font-weight:900;">★ ANCLA</span>` : ''}
                </div>
                <div style="font-size:0.82rem; color:#94a3b8; margin-top:3px;">
                  ${moduloActivo === 'hibrido'
                    ? `${item.series ? `${esc(item.series)} rondas` : 'Bloque cronometrado'}${item.objetivo ? ` · ${esc(item.objetivo)}` : ''}`
                    : `${esc(item.series || 4)} series${item.objetivo ? ` · ${esc(item.objetivo)} reps` : ''}${item.intensidad ? ` · ${esc(item.intensidad)}` : ''}`
                  }
                </div>
              </div>
              <span style="font-weight:900; color:${hecho ? '#58cc02' : (esAncla ? '#ffc800' : '#1cb0f6')};">${hecho ? 'Editar' : 'Ir →'}</span>
            </button>
          `;
        }).join('')}

        <div style="margin-top:auto; padding-top:14px; border-top:1px solid #273b45;">
          <button id="btn-fin-dia" class="duo-btn secondary" style="width:100%;">🏆 Finalizar sesión del día</button>
        </div>
      </div>
    `;

    document.getElementById('btn-volver-dias').onclick = () => {
      vista = 'dias';
      render();
    };

    root.querySelectorAll('[data-elegir-ej]').forEach(btn => {
      btn.onclick = () => {
        ejercicioActivoId = btn.dataset.elegirEj;
        reiniciarCronoHibrido();
        vista = 'entrenando';
        render();
      };
    });

    document.getElementById('btn-fin-dia').onclick = () => {
      vista = 'cerrar_sesion';
      render();
    };
  }

  // TARJETA 3: EJERCICIO ACTIVO (FUERZA CON ANCLA/RIR/VIDEO | HÍBRIDO CON CRONO ASCENDENTE)
  function renderTarjeta3Entrenando(root) {
    const item = rutinas.find(r => String(r.id) === String(ejercicioActivoId));
    if (!item) {
      vista = 'ejercicios';
      render();
      return;
    }

    const video = item.catalogo?.video_url || item.catalogo?.url_media || '';
    const esAncla = !!item.catalogo?.es_ancla;

    if (moduloActivo === 'hibrido') {
      const ultimaH = registrosHistorialHibrido[item.id] || registrosHistorialHibrido[(item.ejercicio || '').toLowerCase()];
      const textoPasado = ultimaH
        ? resumenMarcaHibrido(ultimaH)
        : 'Primera vez — ¡A marcar tu primer registro!';
      const corriendo = cronoInicioMs != null;

      root.innerHTML = `
        <div class="duo-card">
          <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:12px;">
            <button class="duo-btn ghost" id="btn-volver-ej" style="padding:8px 12px; font-size:0.85rem;">← Ejercicios</button>
            ${video ? `
              <a href="${esc(video)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
                <button type="button" class="duo-btn ghost" style="padding:8px 12px; font-size:0.82rem; color:#1cb0f6;">🎬 Ver técnica</button>
              </a>
            ` : `<span style="background:#1e293b; padding:5px 10px; border-radius:8px; font-size:0.82rem; font-weight:800; color:#1cb0f6;">⚡ Híbrido</span>`}
          </div>

          <h2 style="margin:0 0 6px 0; color:#f8fafc; font-family:'Fredoka', sans-serif;">${esc(item.ejercicio)}</h2>

          <div class="info-chips">
            ${item.series ? `<span class="info-chip">Rondas: ${esc(item.series)}</span>` : ''}
            ${item.objetivo ? `<span class="info-chip">Meta: ${esc(item.objetivo)}</span>` : ''}
            ${item.intensidad ? `<span class="info-chip">Ritmo: ${esc(item.intensidad)}</span>` : ''}
          </div>

          ${item.notas ? `<div style="background:#0f172a; border-left:3px solid #1cb0f6; padding:8px 10px; border-radius:8px; font-size:0.85rem; color:#cbd5e1; margin-bottom:10px;">📝 ${esc(item.notas)}</div>` : ''}

          <div style="color:#1cb0f6; font-weight:800; font-size:0.9rem; margin-bottom:6px;">
            Última marca: ${esc(textoPasado)}
          </div>

          <div class="caja-crono-hibrido">
            <div style="font-size:0.8rem; color:#94a3b8; font-weight:800; letter-spacing:1px;">CRONÓMETRO ASCENDENTE</div>
            <div id="crono-hibrido-display" class="crono-display">${formatearSegundos(obtenerSegundosCrono())}</div>
            <div class="row" style="gap:10px;">
              <button id="btn-crono-toggle" class="duo-btn ${corriendo ? 'ghost' : 'secondary'}" style="flex:2;">
                ${corriendo ? '⏸ Pausar' : (cronoAcumuladoMs > 0 ? '▶ Seguir' : '▶ Iniciar')}
              </button>
              <button id="btn-crono-reset" class="duo-btn ghost" style="flex:1;">↺ Cero</button>
            </div>
          </div>

          <button id="btn-ir-topset" class="duo-btn" style="width:100%;">
            ✓ Terminé — Registrar tiempo y metros
          </button>
        </div>
      `;

      document.getElementById('btn-volver-ej').onclick = () => {
        limpiarTimers(true);
        vista = 'ejercicios';
        render();
      };

      document.getElementById('btn-crono-toggle').onclick = () => {
        if (cronoInicioMs == null) {
          cronoInicioMs = Date.now();
          if (intervaloCrono) clearInterval(intervaloCrono);
          intervaloCrono = setInterval(() => {
            const disp = document.getElementById('crono-hibrido-display');
            if (disp) disp.textContent = formatearSegundos(obtenerSegundosCrono());
          }, 250);
        } else {
          pausarCronoHibrido();
        }
        renderTarjeta3Entrenando(root);
      };

      document.getElementById('btn-crono-reset').onclick = () => {
        reiniciarCronoHibrido();
        renderTarjeta3Entrenando(root);
      };

      document.getElementById('btn-ir-topset').onclick = () => {
        limpiarTimers(false);
        vista = 'topset';
        render();
      };
      return;
    }

    // MODO FUERZA
    const key = String(item.id);
    const seriesMeta = parseInt(item.series, 10) || 4;
    if (!seriesCompletadas[key]) {
      seriesCompletadas[key] = Array(seriesMeta).fill(false);
    }
    const estado = seriesCompletadas[key];
    const ultimaCarga = registrosHistorialFuerza[item.id] || registrosHistorialFuerza[(item.ejercicio || '').toLowerCase()];
    const textoPasado = ultimaCarga
      ? `${ultimaCarga.peso_kg} kg × ${ultimaCarga.repeticiones} reps${ultimaCarga.rm_estimado ? ` (1RM est: ${ultimaCarga.rm_estimado} kg)` : ''}`
      : 'Primera vez — Elegí un peso cómodo';

    root.innerHTML = `
      <div class="duo-card ${esAncla ? 'ancla-card' : ''}">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:12px;">
          <button class="duo-btn ghost" id="btn-volver-ej" style="padding:8px 12px; font-size:0.85rem;">← Ejercicios</button>
          ${video ? `
            <a href="${esc(video)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
              <button type="button" class="duo-btn ghost" style="padding:8px 12px; font-size:0.82rem; color:#1cb0f6;">🎬 Ver técnica</button>
            </a>
          ` : ''}
        </div>

        ${esAncla ? `
          <div class="ancla-banner">
            <span style="font-size:1.5rem;">⭐</span>
            <div>
              <div style="font-family:'Fredoka', sans-serif; color:#ffc800; font-size:0.98rem; letter-spacing:0.3px;">EJERCICIO ANCLA</div>
              <div style="font-size:0.78rem; color:#fef08a; font-weight:700;">Clave para medir tu evolución de fuerza y 1RM. ¡Concentrate en tu mejor serie!</div>
            </div>
          </div>
        ` : ''}

        <h2 style="margin:0 0 6px 0; color:#f8fafc; font-family:'Fredoka', sans-serif;">${esc(item.ejercicio)}</h2>

        <div class="info-chips">
          <span class="info-chip">Series: ${seriesMeta}</span>
          ${item.objetivo ? `<span class="info-chip">Reps: ${esc(item.objetivo)}</span>` : ''}
          ${item.intensidad ? `<span class="info-chip">RIR/Carga: ${esc(item.intensidad)}</span>` : ''}
        </div>

        ${item.notas ? `<div style="background:#0f172a; border-left:3px solid #ffc800; padding:8px 10px; border-radius:8px; font-size:0.85rem; color:#cbd5e1; margin-bottom:10px;">📝 ${esc(item.notas)}</div>` : ''}

        <div style="color:#1cb0f6; font-weight:800; font-size:0.9rem; margin-bottom:12px;">
          Top Set pasado: ${esc(textoPasado)}
        </div>

        <div id="zona-descanso"></div>

        <div style="font-size:0.82rem; color:#94a3b8; font-weight:700;">Tocá cada bloque al terminar la serie:</div>
        <div class="barra-series">
          ${estado.map((hecho, idx) => `
            <div class="bloque-serie ${hecho ? 'hecho' : ''}" data-serie-idx="${idx}">
              ${hecho ? '✓' : idx + 1}
            </div>
          `).join('')}
        </div>

        <button id="btn-ir-topset" class="duo-btn" style="width:100%;">
          ✓ Terminé — Cargar Top Set
        </button>
      </div>
    `;

    pintarZonaDescanso();

    document.getElementById('btn-volver-ej').onclick = () => {
      limpiarTimers(true);
      vista = 'ejercicios';
      render();
    };

    root.querySelectorAll('[data-serie-idx]').forEach(bloque => {
      bloque.onclick = () => {
        const idx = Number(bloque.dataset.serieIdx);
        estado[idx] = !estado[idx];

        if (navigator.vibrate) navigator.vibrate(25);

        if (estado[idx]) {
          iniciarDescanso(60);
        }

        renderTarjeta3Entrenando(root);
      };
    });

    document.getElementById('btn-ir-topset').onclick = () => {
      limpiarTimers(true);
      vista = 'topset';
      render();
    };
  }

  function iniciarDescanso(segundos) {
    if (intervaloDescanso) clearInterval(intervaloDescanso);
    tiempoRestante = segundos;
    pintarZonaDescanso();

    intervaloDescanso = setInterval(() => {
      if (tiempoRestante > 1) {
        tiempoRestante--;
        pintarZonaDescanso();
      } else {
        clearInterval(intervaloDescanso);
        intervaloDescanso = null;
        tiempoRestante = 0;
        if (navigator.vibrate) navigator.vibrate([80, 40, 80]);
        pintarZonaDescanso();
      }
    }, 1000);
  }

  function pintarZonaDescanso() {
    const zona = document.getElementById('zona-descanso');
    if (!zona) return;

    if (tiempoRestante <= 0) {
      zona.innerHTML = '';
      return;
    }

    zona.innerHTML = `
      <div class="caja-descanso">
        <div>
          <div style="font-size:0.75rem; color:#94a3b8; font-weight:800;">DESCANSANDO</div>
          <div style="font-size:1.4rem; font-weight:900; color:#1cb0f6;">⏱️ ${tiempoRestante}s</div>
        </div>
        <button id="btn-saltear-descanso" class="duo-btn ghost" style="padding:8px 12px; font-size:0.82rem;">Saltear</button>
      </div>
    `;

    const btnSaltear = document.getElementById('btn-saltear-descanso');
    if (btnSaltear) {
      btnSaltear.onclick = () => {
        if (intervaloDescanso) clearInterval(intervaloDescanso);
        intervaloDescanso = null;
        tiempoRestante = 0;
        pintarZonaDescanso();
      };
    }
  }

  // TARJETA 4: CARGAR TOP SET (FUERZA) O TIEMPO + METROS (HÍBRIDO)
  function renderTarjeta4TopSet(root) {
    const item = rutinas.find(r => String(r.id) === String(ejercicioActivoId));
    if (!item) {
      vista = 'ejercicios';
      render();
      return;
    }

    if (moduloActivo === 'hibrido') {
      const segsCrono = obtenerSegundosCrono();
      const tiempoInicial = segsCrono > 0 ? formatearSegundos(segsCrono) : '';
      const ultimaH = registrosHistorialHibrido[item.id] || registrosHistorialHibrido[(item.ejercicio || '').toLowerCase()];

      root.innerHTML = `
        <div class="duo-card" style="text-align:center;">
          <div style="font-size:2rem; margin-bottom:4px;">⏱️</div>
          <h2 style="margin:0 0 6px 0; color:#1cb0f6; font-family:'Fredoka', sans-serif;">¡Bloque terminado!</h2>
          <p style="margin:0 0 18px 0; color:#cbd5e1; font-weight:700;">
            Registrá tu marca en <strong>${esc(item.ejercicio)}</strong>:
          </p>

          <form id="form-tiempo-hibrido">
            <div class="row" style="gap:12px; margin-bottom:18px;">
              <div style="flex:1;">
                <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">TIEMPO (mm:ss)</label>
                <input id="inp-tiempo" class="duo-input" type="text" maxlength="10" placeholder="4:30" value="${esc(tiempoInicial)}" />
              </div>
              <div style="flex:1;">
                <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">METROS</label>
                <input id="inp-metros" class="duo-input" type="number" step="1" min="0" placeholder="0" value="${ultimaH?.distancia_metros ?? ''}" />
              </div>
            </div>

            <button type="submit" id="btn-guardar-tiempo" class="duo-btn secondary" style="width:100%; font-size:1.05rem;">Guardar marca</button>
            <button type="button" id="btn-cancelar-ts" class="duo-btn ghost" style="width:100%; margin-top:8px;">Volver al cronómetro</button>
          </form>
        </div>
      `;

      document.getElementById('btn-cancelar-ts').onclick = () => {
        vista = 'entrenando';
        render();
      };

      document.getElementById('form-tiempo-hibrido').onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-guardar-tiempo');
        const tiempoSeg = parsearTiempoASegundos(document.getElementById('inp-tiempo').value);
        if (Number.isNaN(tiempoSeg)) {
          alert('Formato de tiempo inválido. Usá mm:ss (ej: 4:30) o segundos (ej: 90).');
          return;
        }

        const metrosTxt = document.getElementById('inp-metros').value.trim();
        const metros = metrosTxt !== '' ? Number(metrosTxt) : null;

        if (tiempoSeg === null && metros === null) {
          alert('Cargá al menos el tiempo o los metros para guardar.');
          return;
        }

        btn.disabled = true;
        btn.textContent = 'Guardando...';

        const { error } = await supabase.from('registro_hibrido').insert({
          alumno_id: perfilAlumno.id,
          rutina_id: item.id,
          ejercicio_id: item.ejercicio_id || null,
          dia: item.dia || `Día ${diaSeleccionadoNum}`,
          ejercicio: item.ejercicio,
          tiempo_segundos: tiempoSeg,
          distancia_metros: metros
        });

        if (error) {
          alert('Error al guardar: ' + error.message);
          btn.disabled = false;
          btn.textContent = 'Guardar marca';
          return;
        }

        const datoNuevo = { tiempo_segundos: tiempoSeg, distancia_metros: metros };
        registrosHistorialHibrido[item.id] = datoNuevo;
        registrosHistorialHibrido[(item.ejercicio || '').toLowerCase()] = datoNuevo;
        ejerciciosCompletadosHoy.add(String(item.id));
        reiniciarCronoHibrido();
        if (navigator.vibrate) navigator.vibrate([40, 40, 40]);

        ultimaCelebracion = {
          titulo: `${item.ejercicio}`,
          detalle: `Marca registrada: ${resumenMarcaHibrido(datoNuevo)}`,
          xp: 10,
          destino: 'ejercicios'
        };
        vista = 'celebracion';
        render();
      };
      return;
    }

    // MODO FUERZA
    const ultimaCarga = registrosHistorialFuerza[item.id] || registrosHistorialFuerza[(item.ejercicio || '').toLowerCase()];

    root.innerHTML = `
      <div class="duo-card" style="text-align:center;">
        <div style="font-size:2rem; margin-bottom:4px;">💪</div>
        <h2 style="margin:0 0 6px 0; color:#58cc02; font-family:'Fredoka', sans-serif;">¡Muy bien, terminaste!</h2>
        <p style="margin:0 0 18px 0; color:#cbd5e1; font-weight:700;">
          ¿Cuál fue tu Top Set en <strong>${esc(item.ejercicio)}</strong>?
        </p>

        <form id="form-topset-v2">
          <div class="row" style="gap:12px; margin-bottom:16px;">
            <div style="flex:1;">
              <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">KG</label>
              <input id="inp-kg" class="duo-input" type="number" step="0.5" min="0" required placeholder="0" value="${ultimaCarga ? ultimaCarga.peso_kg : ''}" />
            </div>
            <div style="flex:1;">
              <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">REPS</label>
              <input id="inp-reps" class="duo-input" type="number" min="1" required placeholder="0" value="${ultimaCarga ? ultimaCarga.repeticiones : ''}" />
            </div>
          </div>

          <button type="submit" id="btn-guardar-ts" class="duo-btn" style="width:100%; font-size:1.05rem;">Guardar Top Set</button>
          <button type="button" id="btn-cancelar-ts" class="duo-btn ghost" style="width:100%; margin-top:8px;">Volver al ejercicio</button>
        </form>
      </div>
    `;

    document.getElementById('btn-cancelar-ts').onclick = () => {
      vista = 'entrenando';
      render();
    };

    document.getElementById('form-topset-v2').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-guardar-ts');
      const peso = Number(document.getElementById('inp-kg').value);
      const reps = parseInt(document.getElementById('inp-reps').value, 10);

      btn.disabled = true;
      btn.textContent = 'Guardando...';

      const rm = calcular1RM(peso, reps);

      const { error } = await supabase.from('registro_fuerza').insert({
        alumno_id: perfilAlumno.id,
        rutina_id: item.id,
        dia: item.dia || `Día ${diaSeleccionadoNum}`,
        ejercicio: item.ejercicio,
        peso_kg: peso,
        reps,
        rm_estimado: rm
      });

      if (error) {
        alert('Error al guardar: ' + error.message);
        btn.disabled = false;
        btn.textContent = 'Guardar Top Set';
        return;
      }

      const datoNuevo = { peso_kg: peso, repeticiones: reps, rm_estimado: rm };
      registrosHistorialFuerza[item.id] = datoNuevo;
      registrosHistorialFuerza[(item.ejercicio || '').toLowerCase()] = datoNuevo;
      ejerciciosCompletadosHoy.add(String(item.id));
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);

      ultimaCelebracion = {
        titulo: `${item.ejercicio}`,
        detalle: `Tu Top Set fue ${peso} kg × ${reps} reps${rm ? ` (1RM est: ${rm} kg)` : ''}`,
        xp: 10,
        destino: 'ejercicios'
      };
      vista = 'celebracion';
      render();
    };
  }

  // TARJETA FINAL: CERRAR SESIÓN CON RPE (1-10) Y NOTAS
  function renderTarjetaCerrarSesion(root) {
    limpiarTimers(true);
    const items = rutinas.filter(r => r.modulo === moduloActivo && r.dia_num === diaSeleccionadoNum);
    const nombreDia = items[0]?.dia || `Día ${diaSeleccionadoNum}`;
    const hechosCount = items.filter(i => ejerciciosCompletadosHoy.has(String(i.id))).length;
    let rpeSeleccionado = null;

    root.innerHTML = `
      <div class="duo-card">
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:10px;">
          <button class="duo-btn ghost" id="btn-volver-lista" style="padding:8px 12px; font-size:0.85rem;">← Volver</button>
          <strong style="color:#ffc800; font-size:0.9rem;">${esc(nombreDia)}</strong>
        </div>

        <h2 style="margin:6px 0 4px 0; color:#f8fafc; font-family:'Fredoka', sans-serif; text-align:center;">
          ¿Qué tan exigente fue hoy?
        </h2>
        <p style="margin:0; color:#94a3b8; font-size:0.88rem; text-align:center;">
          Elegí tu esfuerzo percibido (RPE 1 = muy suave · 10 = al límite)
        </p>

        <div class="rpe-grid" id="rpe-grid">
          ${[1,2,3,4,5,6,7,8,9,10].map(n => `
            <button type="button" class="rpe-btn" data-rpe="${n}">${n}</button>
          `).join('')}
        </div>

        <label style="display:block; font-size:0.8rem; color:#94a3b8; font-weight:800; margin-bottom:6px;">NOTAS DE LA SESIÓN (OPCIONAL)</label>
        <textarea id="inp-notas-ses" class="duo-input texto" rows="3" maxlength="250" placeholder="Cómo te sentiste, molestias, energía..."></textarea>

        <button id="btn-confirmar-cierre" class="duo-btn" style="width:100%; margin-top:auto;">
          🏆 Guardar y finalizar sesión
        </button>
      </div>
    `;

    document.getElementById('btn-volver-lista').onclick = () => {
      vista = 'ejercicios';
      render();
    };

    root.querySelectorAll('[data-rpe]').forEach(btn => {
      btn.onclick = () => {
        rpeSeleccionado = Number(btn.dataset.rpe);
        root.querySelectorAll('[data-rpe]').forEach(b => b.classList.remove('activo'));
        btn.classList.add('activo');
      };
    });

    document.getElementById('btn-confirmar-cierre').onclick = async (e) => {
      if (!rpeSeleccionado) {
        alert('Elegí un número de RPE del 1 al 10 antes de finalizar.');
        return;
      }

      const btn = e.currentTarget;
      const notas = document.getElementById('inp-notas-ses').value.trim() || null;

      btn.disabled = true;
      btn.textContent = 'Guardando sesión...';

      const { error } = await supabase.from('registro_sesiones').insert({
        alumno_id: perfilAlumno.id,
        modulo: moduloActivo,
        dia: nombreDia,
        dia_num: diaSeleccionadoNum,
        rpe: rpeSeleccionado,
        notas
      });

      if (error) {
        alert('Error al finalizar sesión: ' + error.message);
        btn.disabled = false;
        btn.textContent = '🏆 Guardar y finalizar sesión';
        return;
      }

      const nuevaSes = { modulo: moduloActivo, dia: nombreDia, dia_num: diaSeleccionadoNum };
      if (moduloActivo === 'fuerza') ultimaSesionFuerza = nuevaSes;
      else ultimaSesionHibrido = nuevaSes;

      ultimaCelebracion = {
        titulo: '¡Sesión completada! 🏆',
        detalle: `Terminaste ${nombreDia} · RPE ${rpeSeleccionado}/10 (${hechosCount} ejercicios)`,
        xp: 50 + (hechosCount * 10),
        destino: 'dias'
      };
      vista = 'celebracion';
      render();
    };
  }

  // TARJETA CELEBRACIÓN Y VUELTA AUTOMÁTICA
  function renderTarjeta4Continuacion(root) {
    limpiarTimers(true);
    const c = ultimaCelebracion || { titulo: '¡Listo!', detalle: '', xp: 10, destino: 'ejercicios' };

    root.innerHTML = `
      <div class="duo-card" id="card-celebracion" style="text-align:center; border-color:#58cc02; cursor:pointer; padding:28px 18px; justify-content:center;">
        <div style="font-size:3rem; margin-bottom:8px;">🎉</div>
        <h2 style="margin:0 0 8px 0; color:#f8fafc; font-family:'Fredoka', sans-serif;">${esc(c.titulo)}</h2>
        <p style="margin:0 0 16px 0; color:#bbf7d0; font-size:1.1rem; font-weight:800;">${esc(c.detalle)}</p>
        <div>
          <span style="display:inline-block; background:#1e293b; border:2px solid #ffc800; color:#ffc800; padding:8px 18px; border-radius:12px; font-weight:900; font-size:1.1rem;">
            +${c.xp} XP
          </span>
        </div>
        <p style="margin:18px 0 0 0; color:#94a3b8; font-size:0.85rem;">
          Volviendo en 4 segundos... (tocá para seguir ya)
        </p>
      </div>
    `;

    const irSiguiente = () => {
      limpiarTimers(true);
      vista = c.destino;
      render();
    };

    document.getElementById('card-celebracion').onclick = irSiguiente;
    timeoutCelebracion = setTimeout(irSiguiente, 4000);
  }
}
