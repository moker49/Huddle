@echo off
setlocal
if not defined npm_node_execpath (
  echo Run this launcher through npm. 1>&2
  exit /b 1
)
"%npm_node_execpath%" %*
