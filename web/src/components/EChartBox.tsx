import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';

interface EChartBoxProps {
  option: echarts.EChartsCoreOption;
  height?: number;
  onPointClick?: (name: string) => void;
}

export function EChartBox({ option, height = 280, onPointClick }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = echarts.init(containerRef.current, undefined, { renderer: 'svg' });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true });

    chart.off('click');
    if (onPointClick) {
      chart.on('click', (params: { name?: string }) => {
        if (params.name) onPointClick(params.name);
      });
    }
  }, [option, onPointClick]);

  return <div ref={containerRef} style={{ width: '100%', height }} />;
}
