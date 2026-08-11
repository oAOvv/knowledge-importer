@echo off
setlocal
set "KNOWLEDGE_MCP_ROOT=%KNOWLEDGE_ROOT%"
if "%KNOWLEDGE_MCP_ROOT%"=="" set "KNOWLEDGE_MCP_ROOT=C:\knowledge"
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0Knowledge Importer.exe" "%~dp0resources\mcp-server.cjs" --root "%KNOWLEDGE_MCP_ROOT%"
endlocal
