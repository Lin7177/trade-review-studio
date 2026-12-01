"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";

interface EChartProps {
  option: EChartsOption;
  className?: string;
  onClick?: (params: unknown) => void;
}

export function EChart({ option, className, onClick }: EChartProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
    chart.setOption(option, { notMerge: true });
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(ref.current);
    if (onClick) chart.on("click", onClick);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [option, onClick]);

  return <div ref={ref} className={className ?? "chart"} />;
}
