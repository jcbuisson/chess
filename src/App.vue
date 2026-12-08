<template>
   <div class="flex items-center justify-center w-screen h-screen">

      <div class="flex flex-col w-[min(100vw,100vh)]">
         <div class="flex gap-2 px-2 py-1 bg-gray-800 items-center">
            <button @click="resetGame" class="px-4 py-1 bg-gray-800 text-gray-100 rounded hover:bg-gray-600">
               <svg viewBox="0 0 24 24" class="h-5 w-5"><path fill="currentColor" :d="mdiReload" /></svg>
            </button>
            <button @click="resetGame960" class="px-4 py-1 bg-gray-800 text-white rounded hover:bg-gray-600">
               <span class="text-gray-100 text-sm">960</span>
            </button>
            <button @click="reverseGame" :disabled="isComputing" class="px-4 py-1 bg-gray-800 text-gray-100 rounded hover:bg-gray-600">
               <svg viewBox="0 0 24 24" class="h-È w-6"><path fill="currentColor" :d="mdiToggleSwitch" /></svg>
            </button>
            <a href="https://github.com/jcbuisson/chess" target="_blank" rel="noopener" class="px-2 py-1 text-gray-200 hover:text-white">
               <svg viewBox="0 0 24 24" class="h-5 w-5"><path fill="currentColor" :d="mdiGithub" /></svg>
            </a>
            
            <div class="ml-auto flex items-center gap-3">
            <svg v-if="isComputing" class="animate-spin h-4 w-4 text-gray-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
               <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
               <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
            </svg>
            <div class="flex items-center gap-1">
               <span class="text-gray-400 text-sm">Depth</span>
               <button v-for="d in [2, 3, 4]" :key="d" @click="depth = d" :disabled="isComputing"
                  :class="['px-2 py-1 text-sm rounded', depth === d ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600']">
                  {{ d }}
               </button>
            </div>
            </div>
         </div>
         <TheChessboard
            :boardConfig="boardConfig"
            @board-created="(api) => (boardAPI = api)"
            @move="onMove"
            @checkmate="onCheckmate"
            @stalemate="onStalemate"
            @draw="onDraw"
         ></TheChessboard>
      </div>

   </div>

   <Transition name="modal">
      <div v-if="modalMessage" class="fixed inset-0 flex items-center justify-center z-50">
         <div class="absolute inset-0 bg-black/60" @click="modalMessage = null"></div>
         <div class="relative bg-gray-800 text-white rounded-xl shadow-2xl px-10 py-8 flex flex-col items-center gap-5 min-w-[220px]">
            <span class="text-2xl font-semibold">{{ modalMessage }}</span>
            <button @click="modalMessage = null" class="px-6 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-medium">OK</button>
         </div>
      </div>
   </Transition>

   <VersionUpdater></VersionUpdater>

</template>

<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { mdiReload, mdiToggleSwitch, mdiGithub } from '@mdi/js'
import { TheChessboard } from 'vue3-chessboard'
import 'vue3-chessboard/style.css'

import { createInitialBoard, createInitial960Board, chessIsWhiteToPlay, chessPrint, chessParse,
   chessPossibleMoves, moveToString, moveResultingChess } from "/asscript/build/release.js"

import VersionUpdater from "/src/components/VersionUpdater.vue";

let chess
let boardAPI

const boardConfig = {
   fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
   coordinates: true,
}

const isHumanWhite = ref(true)
const depth = ref(2)
const isComputing = ref(false)
const modalMessage = ref(null)

let worker
let searchTimeout
const SEARCH_TIME_MS = 3000
const STORAGE_KEY = 'chess_game_state'

function saveState() {
   try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
         fen: chessPrint(chess),
         pgn: boardAPI.getPgn(),
         isHumanWhite: isHumanWhite.value,
         depth: depth.value,
      }))
   } catch (error) {
      console.error('Failed to save game state', error)
   }
}

function boardFen(engineFen) {
   const fields = engineFen.split(' ')
   fields[2] = fields[2].replace(/-/g, '') || '-'
   return fields.join(' ')
}

watch(depth, saveState)

onMounted(() => {
   chess = createInitialBoard()

   try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
         const state = JSON.parse(saved)
         if (state.pgn) boardAPI.loadPgn(state.pgn)
         else boardAPI.setPosition(boardFen(state.fen))
         chess = chessParse(state.fen)
         depth.value = state.depth ?? 2
         isHumanWhite.value = state.isHumanWhite ?? true
         setBoardOrientation(isHumanWhite.value)
      }
   } catch (error) {
      console.error('Failed to restore game state', error)
      boardAPI.resetBoard()
   }

   document.addEventListener('visibilitychange', onVisibilityChange)
   window.addEventListener('pagehide', stopComputerMove)
   window.addEventListener('pageshow', playComputerMove)
   playComputerMove()
})

onUnmounted(() => {
   document.removeEventListener('visibilitychange', onVisibilityChange)
   window.removeEventListener('pagehide', stopComputerMove)
   window.removeEventListener('pageshow', playComputerMove)
   stopComputerMove()
})

function onVisibilityChange() {
   if (document.hidden) stopComputerMove()
   else playComputerMove()
}

function stopComputerMove() {
   clearTimeout(searchTimeout)
   worker?.terminate()
   worker = undefined
   isComputing.value = false
}

function playComputerMove() {
   const isComputerTurn = chessIsWhiteToPlay(chess) !== isHumanWhite.value
   const shouldPlay = isComputerTurn && !boardAPI.getIsGameOver()
   boardAPI.setConfig({ viewOnly: shouldPlay })
   if (!shouldPlay || document.hidden || worker) return

   const moves = chessPossibleMoves(chess)
   let bestMove
   function finishSearch() {
      stopComputerMove()

      const move = bestMove && applyComputerMove(bestMove)
         ? bestMove
         : moves.find(candidate => candidate !== bestMove && applyComputerMove(candidate))
      if (move) {
         chess = moveResultingChess(move)
         saveState()
      } else {
         modalMessage.value = 'The computer could not play a move.'
      }
      boardAPI.setConfig({ viewOnly: !move || boardAPI.getIsGameOver() })
   }

   try {
      const search = new Worker(new URL('./chess.worker.js', import.meta.url), { type: 'module' })
      worker = search
      isComputing.value = true
      search.onmessage = ({ data: { bestMoveStr, done } }) => {
         if (worker !== search) return
         if (done) finishSearch()
         else bestMove = moves.find(move => moveToString(move) === bestMoveStr) ?? bestMove
      }
      search.onerror = (error) => {
         if (worker !== search) return
         console.error('Failed to compute a move', error)
         finishSearch()
      }
      searchTimeout = setTimeout(finishSearch, SEARCH_TIME_MS)
      search.postMessage({ fen: chessPrint(chess), depth: depth.value })
   } catch (error) {
      console.error('Failed to compute a move', error)
      finishSearch()
   }
}

function applyComputerMove(move) {
   const [piece, notation] = moveToString(move).split(' ')
   if (notation === 'O-O' || notation === 'O-O-O') return boardAPI.move(notation)

   const [from, to] = notation.split(/[-x]/)
   const promotion = piece.toLowerCase() === 'p' && /[18]$/.test(to) ? 'q' : undefined
   return boardAPI.move({ from, to, promotion })
}

function moveEventToString(moveEvent) {
   const piece = moveEvent.color === 'w' ? moveEvent.piece.toUpperCase() : moveEvent.piece
   if (moveEvent.san === 'O-O') {
      return `${piece} O-O`
   }
   if (moveEvent.san === 'O-O-O') {
      return `${piece} O-O-O`
   }
   if (moveEvent.captured) {
      return `${piece} ${moveEvent.from}x${moveEvent.to}`
   }
   return `${piece} ${moveEvent.from}-${moveEvent.to}`
}

function onMove(moveEvent) {
   if ((moveEvent.color === 'w') !== isHumanWhite.value) return

   const notation = moveEventToString(moveEvent)
   const move = chessPossibleMoves(chess).find(move => moveToString(move) === notation)
   chess = moveResultingChess(move)
   saveState()
   playComputerMove()
}

const isWhiteOrientation = ref(true)
function resetBoardOrientation() {
   if (!isWhiteOrientation.value) boardAPI.toggleOrientation()
   isWhiteOrientation.value = true
}
function setBoardOrientation(isWhite) {
   if (isWhite === isWhiteOrientation.value) return
   isWhiteOrientation.value = isWhite
   boardAPI.toggleOrientation()
}

function resetGame() {
   stopComputerMove()
   resetBoardOrientation()
   chess = createInitialBoard()
   isHumanWhite.value = true
   boardAPI.resetBoard()
   boardAPI.setConfig({ viewOnly: false })
   saveState()
}

function resetGame960() {
   stopComputerMove()
   resetBoardOrientation()
   chess = createInitial960Board()
   isHumanWhite.value = true
   boardAPI.setPosition(boardFen(chessPrint(chess)))
   boardAPI.setConfig({ viewOnly: false })
   saveState()
}

function reverseGame() {
   if (boardAPI.getIsGameOver() || chessIsWhiteToPlay(chess) !== isHumanWhite.value) return
   isHumanWhite.value = !isHumanWhite.value
   setBoardOrientation(isHumanWhite.value)
   saveState()
   playComputerMove()
}

function onCheckmate(isMated) {
   modalMessage.value = isMated === 'b' ? 'Black wins!' : 'White wins!'
}

function onStalemate() {
   modalMessage.value = 'Stalemate!'
}

function onDraw() {
   modalMessage.value = 'Draw!'
}
</script>

<style scoped>
.modal-enter-active, .modal-leave-active { transition: opacity 0.2s; }
.modal-enter-from, .modal-leave-to { opacity: 0; }
</style>
