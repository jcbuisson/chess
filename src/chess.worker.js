import { moveToString, alphabeta, chessBestMove, chessParse } from '/asscript/build/release.js'

self.onmessage = ({ data: { fen, depth } }) => {
   const chess = chessParse(fen)
   for (let currentDepth = 1; currentDepth <= depth; currentDepth++) {
      alphabeta(chess, currentDepth)
      const bestMove = chessBestMove(chess)
      if (bestMove) self.postMessage({ bestMoveStr: moveToString(bestMove) })
   }
   self.postMessage({ done: true })
}
