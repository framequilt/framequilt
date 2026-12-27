import { useEffect, useRef } from 'react';
import { slidePicture, type PictureScene } from './slide-picture';

type Props = { pictureKey: string; width: number; height: number } & PictureScene;

/** A small picture of a fill or devices, drawn by the slide renderer once per key and size and copied in; `pictureKey` must name all it shows. */
export const EnginePicture = ({ pictureKey, width, height, ...scene }: Props) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef(scene);
  shown.current = scene;
  const ratio = Math.max(1, Math.round(window.devicePixelRatio));
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    let live = true;
    void slidePicture(pictureKey, shown.current, width * ratio, height * ratio).then((picture) => {
      if (!live || !picture) return;
      node.width = picture.width;
      node.height = picture.height;
      node.getContext('2d')?.drawImage(picture, 0, 0);
    });
    return () => {
      live = false;
    };
  }, [pictureKey, width, height, ratio]);
  return <canvas ref={canvas} className="engine-picture" width={0} height={0} aria-hidden="true" />;
};
