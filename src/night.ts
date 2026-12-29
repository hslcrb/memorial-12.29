import * as T from "three";
import {
  galacticCenter,
  galacticNorth,
  skyRotation,
} from "./constellations.ts";

// The rows are galactic east-zero, 90 degrees east, and north in the
// equatorial frame. A single transpose undoes the local rotation per frame.
const east = new T.Vector3().crossVectors(galacticNorth, galacticCenter);
const basis = new T.Matrix3().set(
  ...galacticCenter.toArray(),
  ...east.toArray(),
  ...galacticNorth.toArray(),
);
export function orientNight(t: number, local: T.Matrix3, galaxy: T.Matrix3) {
  // Place Orion over the winter sea in the opening view.
  skyRotation(t + 2910, local);
  galaxy.copy(local).transpose().premultiply(basis);
}

// Sample the same two decks at every star, at the meteor trail and at
// the unresolved glow. Use explicit LOD in both fragment and vertex stages.
const decks = `
vec2 winterClouds(vec3 ray){
  vec2 plane=ray.xz/(.21+max(0.,ray.y));
  float high=textureLod(noiseField,plane*vec2(.074,.094)+drift.xy,0.).b;
  float low=textureLod(noiseField,plane*vec2(.135,.19)+drift.zw,0.).b;
  float cover=smoothstep(.46,.75,.68*high+.32*low);
  return vec2(cover,high);
}
float openNight(float cover){
  return (1.-.90*cover)*(1.-smoothstep(.03,.96,snow+rain));
}
`;
export const visibility = `
uniform sampler2D noiseField;
uniform vec4 drift;
uniform float snow,rain;
uniform vec3 moon;
${decks}
float starVisibility(vec3 ray){
  return openNight(winterClouds(ray).x)*smoothstep(.005,.11,ray.y)
    *smoothstep(.011,.014,length(ray-moon));
}
`;

export const nocturne = `
uniform float night;
uniform vec3 moon;
uniform sampler2D milky;
uniform mat3 galaxy;
${decks}
// Airglow and a faint rose band from the coast. The sea uses only these
// low frequencies for its reflected sky, never thousands of point samples.
vec3 afterDark(vec3 ray,bool detail){
  float up=max(0.,ray.y);
  float snowCloud=snow+rain;
  float nearHorizon=exp(-up*6.);
  vec3 c=mix(vec3(.025,.048,.118),vec3(.093,.174,.299),exp(-up*2.1));
  c+=vec3(.22,.133,.090)*nearHorizon;
  c=mix(c,mist*(.57+.43*nearHorizon),snowCloud);
  c=mix(c,mist,smoothstep(-.69,0.,ray.z)*(1.-smoothstep(.0,.13,up)));
  float radius=length(ray-moon);
  vec3 halo=vec3(.23,.28,.34)*(.35*exp(-radius*5.)+.65*exp(-radius*32.));
  if(!detail) return c+halo*(1.-snowCloud);
  vec2 field=winterClouds(ray);
  float clear=openNight(field.x);
  float lift=smoothstep(.005,.22,up);
  if(snowCloud<.999){
    vec3 g=galaxy*ray;
    vec2 uv=vec2(.5+atan(g.y,g.x)/(2.*PI),.5+asin(clamp(g.z,-1.,1.))/PI);
    vec2 dx=dFdx(uv),dy=dFdy(uv);
    dx.x-=round(dx.x);dy.x-=round(dy.x);
    vec3 veil=textureGrad(milky,uv,dx,dy).rgb;
    c+=veil*vec3(.73,.78,.84)*lift*clear;
    c+=halo*clear;
    // A thin ivory crescent with a trace of earthshine. Antialias the
    // illuminated and shaded limbs at the actual drawing-buffer size.
    float aa=clamp(fwidth(radius),.0003,.007);
    float disc=1.-smoothstep(.012-aa,.012+aa,radius);
    float shade=length(ray-moon-vec3(-.0056,.003,-.0031));
    float lit=smoothstep(.012-aa,.012+aa,shade);
    c=mix(c,mix(vec3(.22,.3,.405),vec3(1.,.973,.854),lit),disc*clear);
  }
  vec3 vapour=mix(vec3(.145,.198,.30),mist,snowCloud);
  c=mix(c,vapour*(.66+.57*field.y)+.33*halo,field.x*(.42+.34*snowCloud)*lift);
  // A little spatial dithering keeps a dark display from banding.
  return c+(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.;
}
`;
