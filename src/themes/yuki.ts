import icon from './yuki.svg';
import {skin} from './skin';

/**
 * 雪うさぎ。値は [ライト, ダーク]。
 * 緑（サイドチャットは赤）は送信・ゲージ・スイッチ・リンクだけに使い、ボタンや選択中は地の色を少し濃くするだけにする。
 */
export const yuki = skin('yuki', icon, {
  bg: ['#FCFAF9', '#1C1F1E'],
  sidebar: ['#F1EAE7', '#151817'],
  surface: ['#FFFFFF', '#262A28'],
  border: ['#E2D7D3', '#373D3A'],
  text: ['#2F282A', '#F1EEEC'],
  textMuted: ['#6E6265', '#A7AEAA'],
  selected: ['rgb(74 52 46 / 0.09)', 'rgb(241 238 236 / 0.10)'],
  accent: ['#2F6B42', '#8CCB9B'],
  onAccent: ['#FFFFFF', '#10291A'],
  inlineCodeBg: ['rgb(74 52 46 / 0.07)', 'rgb(241 238 236 / 0.09)'],
  codeBg: ['#FFFFFF', '#181B1A'],
  sideBg: ['#F7F2F0', '#222524'],
  sideAccent: ['#A3324F', '#F08FA3'],
  onSideAccent: ['#FFFFFF', '#3B0D18'],
  ok: ['#1F6FA8', '#7CC0EE'],
  danger: ['#A8400B', '#FFA06B'],
  syntaxKeyword: ['#7A2E9E', '#D9A0FF'],
  syntaxString: ['#1F6B4A', '#8FD9B0'],
  syntaxFunction: ['#2A5DB0', '#8FB8FF'],
  syntaxNumber: ['#9A4600', '#FFB787'],
  syntaxComment: ['#6B6570', '#9C96A6'],
});
