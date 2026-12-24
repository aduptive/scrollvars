import { track, onMotionChange } from 'scrollvars'
import { mountScene, paintScene, reducedMotion } from './scene-lifecycle.mjs'

export function mountSvgScene(section) {
  return mountScene(section, {
    connect: draw => track(section, { view: false, onTravel: draw }),
    paint: paintScene(section),
    reduced: reducedMotion,
    onMotion: onMotionChange,
  })
}
