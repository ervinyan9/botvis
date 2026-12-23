import { Circle, Defs, Ellipse, Path, RadialGradient, Stop } from "react-native-svg";

export function WorkspaceHalo({ accent }: { readonly accent: string }) {
  return (
    <>
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0" stopColor={accent} stopOpacity={0.24} />
          <Stop offset="1" stopColor={accent} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={116} cy={80} rx={116} ry={80} fill="url(#glow)" />
      <Circle cx={116} cy={85} r={77} fill="none" stroke={accent} strokeOpacity={0.12} />
      <Circle cx={116} cy={85} r={61} fill="none" stroke={accent} strokeOpacity={0.2} />
      <Path
        d="M39 36Q46 36 46 28Q46 36 53 36Q46 36 46 44Q46 36 39 36M181 55Q186 55 186 49Q186 55 191 55Q186 55 186 61Q186 55 181 55"
        fill={accent}
      />
      <Circle cx={23} cy={87} r={2} fill={accent} opacity={0.55} />
      <Circle cx={164} cy={25} r={2.5} fill={accent} opacity={0.65} />
      <Circle cx={209} cy={102} r={2} fill={accent} opacity={0.4} />
    </>
  );
}
