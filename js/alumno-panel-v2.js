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

export async function renderAlumnoPanelV2(container, perfilAlumno, perfilConfig, onLogout) {
  let moduloActivo = 'fuerza'; // 'fuerza' | 'hibrido'
  let vista = 'dias'; // 'dias' | 'ejercicios' | 'entrenando' | 'topset' | 'celebracion'

  let rutinas = [];
  let registrosHistorial = {}; // rutina_id o nombre -> { peso_kg, repeticiones }
  let ejerciciosCompletadosHoy = new Set(); // String(rutina.id)
  let seriesCompletadas = {}; // String(rutina.id) -> [bool, ...]

  let diaSeleccionadoNum = null;
  let ejercicioActivoId = null;
  let ultimaCelebracion = null;

  // Timers controlados (nunca se pisan)
  let intervaloDescanso = null;
  let tiempoRestante = 0;
  let timeoutCelebracion = null;

  function limpiarTimers() {
    if (intervaloDescanso) {
      clearInterval(intervaloDescanso);
      intervaloDescanso = null;
    }
    tiempoRestante = 0;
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

      /* Carrusel horizontal de días (Tarjeta 1 — formato vertical alto) */
      .carrusel-dias {
        flex: 1;
        display: flex;
        align-items: stretch;
        gap: 12px;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        padding: 6px 2px 10px 2px;
        scrollbar-width: none;
      }
      .carrusel-dias::-webkit-scrollbar { display: none; }
      .dia-card {
        scroll-snap-align: center;
        flex: 0 0 84%;
        min-height: 52dvh;
        background: linear-gradient(180deg, #1e293b 0%, #131f24 100%);
        border: 2px solid #334155;
        border-bottom: 5px solid #0f172a;
        border-radius: 22px;
        padding: 28px 20px;
        text-align: center;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: center;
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
        padding: 16px;
        margin-bottom: 12px;
        color: #f8fafc;
        cursor: pointer;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .ej-opcion.hecho {
        border-color: #58cc02;
        background: rgba(88, 204, 2, 0.1);
      }

      /* Barra de series (Tarjeta 3) */
      .barra-series {
        display: flex;
        gap: 8px;
        margin: 18px 0;
      }
      .bloque-serie {
        flex: 1;
        height: 60px;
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

      #btn-ir-topset,
      #btn-fin-dia {
        margin-top: auto;
      }

      /* Cronómetro integrado adentro de Tarjeta 3 */
      .caja-descanso {
        background: #0f172a;
        border: 2px solid #1cb0f6;
        border-radius: 16px;
        padding: 14px 16px;
        margin-bottom: 14px;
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

      /* Inputs grandes (Tarjeta 4) */
      .duo-input {
        width: 100%;
        background: #0f172a;
        color: #ffffff;
        border: 2px solid #334155;
        border-radius: 14px;
        padding: 16px;
        font-size: 1.35rem;
        font-weight: 800;
        text-align: center;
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
          <div style="font-size:0.8rem; color:#ffc800; font-weight:800;">Hola
