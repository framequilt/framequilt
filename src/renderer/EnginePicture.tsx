import { useEffect, useRef } from 'react';
import type { PanoramaFill } from '../shared/model/types';
import { backgroundPicture } from './background-picture';

type Props = { pictureKey: string; fill: PanoramaFill; width: number; height: number };

/** A small picture of a fill, drawn by the slide renderer once per key and size and copied in when the element mounts. */
export const EnginePicture = ({ pictureKey, fill, width, height }: Props) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ratio = Math.max(1, Math.round(window.devicePixelRatio));
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    let live = true;
    void backgroundPicture(pictureKey, fill, width * ratio, height * ratio).then((picture) => {
      if (!live || !picture) return;
      node.width = picture.width;
      node.height = picture.height;
      node.getContext('2d')?.drawImage(picture, 0, 0);
    });
    return () => {
      live = false;
    };
  }, [pictureKey, fill, width, height, ratio]);
  return <canvas ref={canvas} className="engine-picture" width={0} height={0} aria-hidden="true" />;
};
