"use client";

import { useEffect, useState } from "react";
import { cabinetApi } from "@/modules/cabinet/lib/api";
import { DEFAULT_SAW, normalizeSaw, type SawSettings } from "@/modules/cabinet/lib/beam-saw";
import { stoneApi } from "@/modules/stone/lib/api";

type OptimizerDto = {
  blade_mm: string | number;
  trim_length_1_mm: string | number;
  trim_length_2_mm: string | number;
  trim_width_1_mm: string | number;
  trim_width_2_mm: string | number;
  max_stages: number;
};

let cached: SawSettings | null = null;
let pending: Promise<SawSettings> | null = null;
let areaCached: SawSettings | null = null;
let areaPending: Promise<SawSettings> | null = null;

export function sawFromApi(row: OptimizerDto): SawSettings {
  return normalizeSaw({
    bladeMm: Number(row.blade_mm),
    trim: {
      length1: Number(row.trim_length_1_mm),
      length2: Number(row.trim_length_2_mm),
      width1: Number(row.trim_width_1_mm),
      width2: Number(row.trim_width_2_mm),
    },
    maxStages: row.max_stages === 2 ? 2 : 3,
  });
}

export function rememberSawSettings(settings: SawSettings) {
  cached = settings;
  pending = Promise.resolve(settings);
}

function loadCached(
  current: () => SawSettings | null,
  pendingRef: () => Promise<SawSettings> | null,
  setPending: (value: Promise<SawSettings> | null) => void,
  setCached: (value: SawSettings) => void,
  read: () => Promise<OptimizerDto>,
): Promise<SawSettings> {
  const hit = current();
  if (hit) return Promise.resolve(hit);
  const inflight = pendingRef();
  if (inflight) return inflight;
  const next = read()
    .then((row) => {
      const settings = sawFromApi(row);
      setCached(settings);
      return settings;
    })
    .catch((error: unknown) => {
      setPending(null);
      throw error;
    });
  setPending(next);
  return next;
}

export function loadSawSettings(): Promise<SawSettings> {
  return loadCached(
    () => cached,
    () => pending,
    (value) => {
      pending = value;
    },
    (value) => {
      cached = value;
    },
    () => cabinetApi.optimizer.get(),
  );
}

export function rememberAreaSawSettings(settings: SawSettings) {
  areaCached = settings;
  areaPending = Promise.resolve(settings);
}

export function loadAreaSawSettings(): Promise<SawSettings> {
  return loadCached(
    () => areaCached,
    () => areaPending,
    (value) => {
      areaPending = value;
    },
    (value) => {
      areaCached = value;
    },
    () => stoneApi.optimizer.get(),
  );
}

function useSawSource(cachedNow: SawSettings | null, load: () => Promise<SawSettings>): SawSettings {
  const [settings, setSettings] = useState<SawSettings>(cachedNow ?? DEFAULT_SAW);

  useEffect(() => {
    let cancelled = false;
    void load()
      .then((row) => {
        if (!cancelled) setSettings(row);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [load]);

  return settings;
}

export function useSawSettings(): SawSettings {
  return useSawSource(cached, loadSawSettings);
}

/** Blade, four trim sides, and stages for Square Meter products. */
export function useAreaSawSettings(): SawSettings {
  return useSawSource(areaCached, loadAreaSawSettings);
}
