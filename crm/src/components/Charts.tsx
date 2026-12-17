import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export function LeadAcquisitionChart({
  data,
}: {
  data: Array<{ label: string; leads: number; abandoned: number; confirmed: number }>;
}) {
  return (
    <div style={{ width: "100%", height: 240 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="nxMintGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.42} />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="nxBlueGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.36} />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(148,163,184,0.1)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: "#64748b", fontSize: 11 }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fill: "#64748b", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0d1424",
              border: "1px solid rgba(46,230,166,0.3)",
              borderRadius: 12,
              fontSize: 12,
              color: "#f8fafc",
            }}
          />
          <Area
            type="monotone"
            dataKey="leads"
            name="Novos leads"
            stroke="#3b82f6"
            strokeWidth={2}
            fill="url(#nxBlueGrad)"
          />
          <Area
            type="monotone"
            dataKey="confirmed"
            name="Pagamentos confirmados"
            stroke="#8b5cf6"
            strokeWidth={2.2}
            fill="url(#nxMintGrad)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const FUNNEL_COLORS = ["#3b82f6", "#60a5fa", "#6366f1", "#8b5cf6", "#a855f7", "#10b981"];

export function ConversionFunnelChart({
  data,
}: {
  data: Array<{ stage: string; count: number }>;
}) {
  return (
    <div style={{ width: "100%", height: 240 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 20, left: 8, bottom: 4 }}>
          <CartesianGrid stroke="rgba(148,163,184,0.1)" strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={{ fill: "#64748b", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="stage"
            width={134}
            tick={{ fill: "#cbd5e1", fontSize: 11.5 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0d1424",
              border: "1px solid rgba(59,130,246,0.35)",
              borderRadius: 12,
              fontSize: 12,
              color: "#f8fafc",
            }}
          />
          <Bar dataKey="count" name="Leads únicos" radius={[0, 8, 8, 0]}>
            {data.map((_, idx) => (
              <Cell key={idx} fill={FUNNEL_COLORS[idx % FUNNEL_COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
