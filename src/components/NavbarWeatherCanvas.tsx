'use client';

import React, { useEffect, useRef } from 'react';
import { LockedThemeId, WeatherThemeId } from '@/lib/weatherTheme';

export default function NavbarWeatherCanvas({ theme }: { theme: WeatherThemeId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (theme === 'default') return;
    const activeTheme: LockedThemeId = theme;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 64;
    let rafId = 0;

    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(320, Math.floor(rect?.width || window.innerWidth));
      height = Math.max(56, Math.floor(rect?.height || 64));
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    // Pre-seed particles per theme
    const raindrops = Array.from({ length: 38 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      len: 11 + Math.random() * 10,
      speed: 3.2 + Math.random() * 2.4,
      alpha: 0.45 + Math.random() * 0.45,
    }));
    const ripples: { x: number; r: number; maxR: number; alpha: number }[] = [];

    const stars = Array.from({ length: 30 }, (_, i) => ({
      x: ((i + 0.5) / 30) * width + (Math.random() - 0.5) * 24,
      y: 8 + Math.random() * (height - 16),
      r: 1.4 + Math.random() * 2.2,
      phase: Math.random() * Math.PI * 2,
      speed: 0.028 + Math.random() * 0.035,
      gold: i % 2 === 0,
    }));
    let meteor = { x: -120, y: 10, vx: 6.5, vy: 1.4, active: false, cooldown: 40 };

    const snowflakes = Array.from({ length: 26 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 2.2 + Math.random() * 2.8,
      vy: 0.55 + Math.random() * 0.75,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 0.02 + Math.random() * 0.025,
      angle: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 0.02,
    }));

    const sunMotes = Array.from({ length: 20 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 2 + Math.random() * 3.5,
      vy: 0.35 + Math.random() * 0.5,
      vx: 0.25 + Math.random() * 0.35,
      phase: Math.random() * Math.PI * 2,
    }));
    let beamX = -180;

    let tick = 0;

    const drawSnowCrystal = (x: number, y: number, r: number, angle: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.strokeStyle = 'rgba(2, 132, 199, 0.75)';
      ctx.lineWidth = 1.15;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(-r, 0);
        ctx.lineTo(r, 0);
        ctx.stroke();
        ctx.rotate(Math.PI / 3);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawStarSparkle = (x: number, y: number, r: number, alpha: number, gold: boolean) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = alpha;
      const color = gold ? '#fde047' : '#bfdbfe';
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 6;

      ctx.beginPath();
      ctx.moveTo(0, -r * 1.8);
      ctx.quadraticCurveTo(r * 0.35, -r * 0.35, r * 1.8, 0);
      ctx.quadraticCurveTo(r * 0.35, r * 0.35, 0, r * 1.8);
      ctx.quadraticCurveTo(-r * 0.35, r * 0.35, -r * 1.8, 0);
      ctx.quadraticCurveTo(-r * 0.35, -r * 0.35, 0, -r * 1.8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const render = () => {
      tick += 1;
      ctx.clearRect(0, 0, width, height);

      if (activeTheme === 'rain') {
        ctx.lineCap = 'round';
        for (const d of raindrops) {
          const dx = -d.len * 0.28;
          const grad = ctx.createLinearGradient(d.x, d.y, d.x + dx, d.y + d.len);
          grad.addColorStop(0, 'rgba(37, 99, 235, 0)');
          grad.addColorStop(1, `rgba(29, 78, 216, ${d.alpha})`);
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + dx, d.y + d.len);
          ctx.stroke();

          d.y += d.speed;
          d.x -= d.speed * 0.28;
          if (d.y > height - 2) {
            if (ripples.length < 18 && Math.random() < 0.45) {
              ripples.push({ x: d.x, r: 1.5, maxR: 7 + Math.random() * 5, alpha: 0.65 });
            }
            d.y = -d.len - Math.random() * 18;
            d.x = Math.random() * (width + 40);
          }
        }

        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          ctx.strokeStyle = `rgba(37, 99, 235, ${rp.alpha})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(rp.x, height - 2.5, rp.r, rp.r * 0.35, 0, 0, Math.PI * 2);
          ctx.stroke();
          rp.r += 0.35;
          rp.alpha -= 0.03;
          if (rp.alpha <= 0 || rp.r >= rp.maxR) {
            ripples.splice(i, 1);
          }
        }
      } else if (activeTheme === 'night') {
        for (const s of stars) {
          s.phase += s.speed;
          const alpha = 0.25 + ((Math.sin(s.phase) + 1) / 2) * 0.75;
          const scale = 0.75 + ((Math.sin(s.phase) + 1) / 2) * 0.5;
          drawStarSparkle(s.x % width, s.y, s.r * scale, alpha, s.gold);
        }

        if (!meteor.active) {
          meteor.cooldown -= 1;
          if (meteor.cooldown <= 0) {
            meteor = {
              x: Math.random() * (width * 0.45),
              y: 6 + Math.random() * 14,
              vx: 6.5 + Math.random() * 2.5,
              vy: 1.2 + Math.random() * 0.6,
              active: true,
              cooldown: 0,
            };
          }
        } else {
          const tailX = meteor.x - meteor.vx * 11;
          const tailY = meteor.y - meteor.vy * 11;
          const grad = ctx.createLinearGradient(tailX, tailY, meteor.x, meteor.y);
          grad.addColorStop(0, 'rgba(253, 224, 71, 0)');
          grad.addColorStop(1, 'rgba(253, 224, 71, 0.95)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(meteor.x, meteor.y);
          ctx.stroke();

          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(meteor.x, meteor.y, 2, 0, Math.PI * 2);
          ctx.fill();

          meteor.x += meteor.vx;
          meteor.y += meteor.vy;
          if (meteor.x > width + 80 || meteor.y > height + 10) {
            meteor.active = false;
            meteor.cooldown = 110 + Math.floor(Math.random() * 90);
          }
        }
      } else if (activeTheme === 'cold') {
        for (const f of snowflakes) {
          f.swayPhase += f.swaySpeed;
          f.angle += f.spin;
          f.y += f.vy;
          f.x += Math.sin(f.swayPhase) * 0.55;
          if (f.y > height + 6) {
            f.y = -6;
            f.x = Math.random() * width;
          }
          if (f.x < -10) f.x = width + 10;
          if (f.x > width + 10) f.x = -10;
          drawSnowCrystal(f.x, f.y, f.r, f.angle);
        }
      } else if (activeTheme === 'hot') {
        // Rotating warm sun aura in top-right + sweeping sunbeam + floating golden motes
        const sunX = width - 72;
        const sunY = 10;
        const pulse = 26 + Math.sin(tick * 0.04) * 5;
        const sunGrad = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, pulse * 2.2);
        sunGrad.addColorStop(0, 'rgba(249, 115, 22, 0.34)');
        sunGrad.addColorStop(0.5, 'rgba(251, 191, 36, 0.18)');
        sunGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(sunX, sunY, pulse * 2.2, 0, Math.PI * 2);
        ctx.fill();

        beamX += 2.4;
        if (beamX > width + 220) beamX = -220;
        const beamGrad = ctx.createLinearGradient(beamX - 120, 0, beamX + 120, 0);
        beamGrad.addColorStop(0, 'rgba(251, 146, 60, 0)');
        beamGrad.addColorStop(0.5, 'rgba(251, 146, 60, 0.22)');
        beamGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = beamGrad;
        ctx.save();
        ctx.transform(1, 0, -0.32, 1, 0, 0);
        ctx.fillRect(beamX - 120, 0, 240, height);
        ctx.restore();

        for (const m of sunMotes) {
          m.phase += 0.04;
          m.y -= m.vy;
          m.x += m.vx + Math.sin(m.phase) * 0.25;
          if (m.y < -6) {
            m.y = height + 6;
            m.x = Math.random() * width;
          }
          if (m.x > width + 8) m.x = -8;
          const alpha = 0.35 + ((Math.sin(m.phase) + 1) / 2) * 0.45;
          ctx.fillStyle = `rgba(234, 88, 12, ${alpha})`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [theme]);

  if (theme === 'default') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 w-full h-16 block"
    />
  );
}
