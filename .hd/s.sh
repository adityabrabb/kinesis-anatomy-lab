#!/bin/bash
# usage: .hd/s.sh name mode dx,dy,dz dist [ty] [tz] ; mode = skin | bone | muscle | skinoff
name=$1; mode=$2; dir=$3; dist=$4; ty=${5:-1.62}; tz=${6:-0.0}
case $mode in
  skin) L="k.API.layers({skin:1,bone:false,muscle:false,nerve:false,artery:false,vein:false}); const s=document.getElementById('skinOp'); if(s){s.value=1; s.dispatchEvent(new Event('input'));}";;
  bone) L="k.API.layers({skin:0,bone:true,muscle:false,nerve:false,artery:false,vein:false});";;
  boneall) L="k.API.layers({skin:0,bone:true,muscle:false,nerve:true,artery:true,vein:true});";;
  muscle) L="k.API.layers({skin:0,bone:true,muscle:true,nerve:false,artery:false,vein:false});";;
  musclenb) L="k.API.layers({skin:0,bone:false,muscle:true,nerve:false,artery:false,vein:false});";;
  full) L="k.API.layers({skin:1,bone:true,muscle:true,nerve:true,artery:true,vein:true});";;
  ghost) L="k.API.layers({skin:0.18,bone:true,muscle:true,nerve:false,artery:false,vein:false});";;
esac
JS="const k=window.__kinesis;  $L k.API.view([$dir],$dist,[0,$ty,$tz]);"
node shot.mjs ${W:-1000x1000} "$name" "$JS" 2200
